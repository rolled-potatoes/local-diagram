import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { releaseVersion } from './release-version.mjs';

const recordFile = 'build.json';
const artifactName = 'macos-arm64';
const tagVersion = /^v1\.0\.(0|[1-9][0-9]*)$/;
const bodyPattern = /^Apple Silicon DMG\n\n```json\n(.*)\n```\n?$/;

function check(condition, message) {
  if (!condition) throw new Error(message);
}

export function releaseTarget(sha, version) {
  return { sha, tag: `v${version}`, name: `Local-Diagram-${version}-arm64.dmg` };
}

async function fingerprint(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return { size: (await stat(file)).size, digest: `sha256:${hash.digest('hex')}` };
}

function validateRecord(record, target) {
  for (const key of ['sha', 'tag', 'name']) {
    check(record[key] === target[key], `Build record ${key} does not match ${target.tag}`);
  }
  check(/^[1-9][0-9]*$/.test(record.runId) && /^[1-9][0-9]*$/.test(record.attempt)
    && /^[1-9][0-9]*$/.test(String(record.size)) && /^sha256:[a-f0-9]{64}$/.test(record.digest),
  'Invalid build record');
  return record;
}

async function verifyArtifact(directory, target) {
  const record = validateRecord(JSON.parse(await readFile(join(directory, recordFile), 'utf8')), target);
  const file = join(directory, record.name);
  const actual = await fingerprint(file);
  check(actual.size === record.size && actual.digest === record.digest, 'Build artifact integrity check failed');
  return { record, file };
}

function releaseBody(record) {
  return "Apple Silicon DMG\n\n```json\n" + JSON.stringify(record) + "\n```";
}

function sameBuild(first, second) {
  return ['sha', 'tag', 'name', 'runId', 'attempt', 'size', 'digest'].every(key => first[key] === second[key]);
}

export async function publishRelease(api, target, artifact, originalArtifact) {
  const { tag, sha } = target;
  let release = await api.findRelease(tag);
  const tagRef = await api.tagRef(tag);
  check(tagRef ? tagRef.type === 'commit' && tagRef.sha === sha : !release, `Unexpected target for ${tag}`);

  if (!release) {
    if (!tagRef) await api.createTag(tag, sha);
    release = await api.createDraft(tag, sha, releaseBody(artifact.record));
  }

  check(release.tag_name === tag && !release.prerelease, `Unexpected release type for ${tag}`);
  const body = bodyPattern.exec(release.body ?? '');
  check(body, `Missing original build record for ${tag}`);
  const record = validateRecord(JSON.parse(body[1]), target);
  const label = `Actions ${record.runId} attempt ${record.attempt}`;

  // A draft always keeps its original build. A published release uses its durable record.
  if (release.draft && !sameBuild(record, artifact.record)) {
    artifact = await originalArtifact(record.runId);
    check(sameBuild(record, artifact.record), `Original build artifact differs for ${tag}`);
  }

  let assets = await api.assets(release.id);
  check(assets.length <= 1, `Unexpected extra assets on ${tag}`);
  const existing = assets[0];
  if (release.draft && existing?.state === 'starter' && existing.size === 0
      && existing.name === record.name && (!existing.label || existing.label === label)) {
    // GitHub can leave an empty starter after a failed upload. Retry the original file.
    await api.deleteStarter(existing.id);
    assets = [];
  }
  if (release.draft && assets.length === 0) {
    await api.upload(release.id, artifact.file, record.name, label);
    assets = await api.assets(release.id);
  }

  const [asset] = assets;
  check(assets.length === 1 && asset.state === 'uploaded' && asset.name === record.name
    && asset.label === label && asset.size === record.size && asset.digest === record.digest,
  `Uploaded asset differs from the original build record for ${tag}`);
  const verifiedTag = await api.tagRef(tag);
  check(verifiedTag?.type === 'commit' && verifiedTag.sha === sha, `Tag target changed for ${tag}`);

  if (release.draft) {
    const latest = await api.latestTag();
    check(!latest || tagVersion.test(latest), `Unrecognized latest release tag: ${latest}`);
    const makeLatest = !latest || BigInt(tagVersion.exec(tag)[1]) > BigInt(tagVersion.exec(latest)[1]);
    release = await api.publish(release.id, makeLatest);
    check(release.draft === false && release.tag_name === tag, `GitHub did not publish ${tag}`);
  }
  return { url: release.html_url, assetId: asset.id, ...record };
}

function gitHub(repository) {
  const base = `repos/${repository}`;
  function request(endpoint, { method = 'GET', body, paginate = false, missing = false, file } = {}) {
    const args = ['api', '--method', method, endpoint];
    if (paginate) args.push('--paginate', '--slurp');
    if (body) args.push('--input', '-');
    if (file) args.push('--input', file, '-H', 'Content-Type: application/x-apple-diskimage');
    try {
      const out = execFileSync('gh', args, {
        input: body ? JSON.stringify(body) : undefined,
        encoding: 'utf8',
        maxBuffer: 32 * 1024 * 1024,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      return out.trim() ? JSON.parse(out) : undefined;
    } catch (error) {
      if (missing && /HTTP 404\b/.test(error.stderr ?? '')) return null;
      throw new Error(`GitHub ${method} ${endpoint} failed: ${error.stderr?.trim() || error.message}`);
    }
  }
  return {
    findRelease: tag => request(`${base}/releases?per_page=100`, { paginate: true }).flat()
      .find(release => release.tag_name === tag),
    tagRef: tag => request(`${base}/git/ref/tags/${tag}`, { missing: true })?.object,
    createTag: (tag, sha) => request(`${base}/git/refs`, { method: 'POST', body: { ref: `refs/tags/${tag}`, sha } }),
    createDraft: (tag, sha, body) => request(`${base}/releases`, {
      method: 'POST', body: { tag_name: tag, target_commitish: sha, name: tag, body, draft: true, make_latest: 'false' },
    }),
    assets: id => request(`${base}/releases/${id}/assets?per_page=100`, { paginate: true }).flat(),
    deleteStarter: id => request(`${base}/releases/assets/${id}`, { method: 'DELETE' }),
    upload: (id, file, name, label) => request(
      `https://uploads.github.com/${base}/releases/${id}/assets?${new URLSearchParams({ name, label })}`,
      { method: 'POST', file },
    ),
    latestTag: () => request(`${base}/releases/latest`, { missing: true })?.tag_name,
    publish: (id, makeLatest) => request(`${base}/releases/${id}`, {
      method: 'PATCH', body: { draft: false, make_latest: String(makeLatest) },
    }),
  };
}

async function main([command, directory]) {
  const { GITHUB_SHA: sha, GITHUB_REPOSITORY: repository, GITHUB_RUN_ID: runId,
    GITHUB_RUN_ATTEMPT: attempt } = process.env;
  const target = releaseTarget(sha, releaseVersion(sha));
  check(execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim() === sha, 'Checkout SHA mismatch');

  if (command === 'record') {
    const record = validateRecord({ ...target, runId, attempt, ...await fingerprint(join(directory, target.name)) }, target);
    await writeFile(join(directory, recordFile), JSON.stringify(record) + '\n', { flag: 'wx' });
    console.log(releaseBody(record));
    return;
  }

  check(command === 'publish', 'Expected record or publish command');
  check(process.env.GITHUB_EVENT_NAME === 'push' && process.env.GITHUB_REF === 'refs/heads/develop',
    'Only develop pushes can publish');
  const artifact = await verifyArtifact(directory, target);
  check(artifact.record.runId === runId, 'Unexpected workflow run in build artifact');

  const temp = await mkdtemp(join(tmpdir(), 'macos-release-'));
  try {
    const result = await publishRelease(gitHub(repository), target, artifact, async originalRun => {
      execFileSync('gh', ['run', 'download', originalRun, '--repo', repository, '--name', artifactName, '--dir', temp],
        { stdio: ['ignore', 'ignore', 'inherit'] });
      const original = await verifyArtifact(temp, target);
      check(original.record.runId === originalRun, 'Unexpected workflow run in original build artifact');
      return original;
    });
    console.log(`[Public release](${result.url})\n\n${releaseBody(result)}`);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main(process.argv.slice(2));
}
