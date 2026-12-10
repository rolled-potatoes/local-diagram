const assert = require('node:assert/strict');
const { test } = require('node:test');

const implementation = import('../scripts/publish-release.mjs');
const sha = 'a'.repeat(40);
const digest = 'sha256:' + 'b'.repeat(64);

function build(number, runId = String(number)) {
  const tag = `v1.0.${number}`;
  const name = `Local-Diagram-1.0.${number}-arm64.dmg`;
  const record = { tag, name, sha, runId, attempt: '1', size: 42, digest };
  return { record, file: `/builds/${runId}/${name}` };
}

function simulatedGitHub() {
  const tags = new Map();
  const releases = new Map();
  const uploads = [];
  let latest = 'v1.0.0';
  let failure;
  return {
    uploads,
    releases,
    tags,
    failUpload(mode) { failure = mode; },
    findRelease: tag => releases.get(tag),
    tagRef: tag => tags.get(tag),
    createTag: (tag, sha) => tags.set(tag, { sha, type: 'commit' }),
    createDraft(tag, sha, body) {
      assert.equal(tags.get(tag).sha, sha);
      assert(!releases.has(tag));
      const release = { id: tag, tag_name: tag, body, draft: true, assets: [] };
      releases.set(tag, release);
      return release;
    },
    assets: id => releases.get(id).assets,
    deleteStarter(id) {
      const release = releases.get(id);
      assert(release.draft);
      assert.equal(release.assets[0].state, 'starter');
      release.assets = [];
    },
    upload(id, file, name, label) {
      const release = releases.get(id);
      assert(release.draft);
      assert.equal(release.assets.length, 0);
      uploads.push(file);
      if (failure === 'interrupt') {
        failure = undefined;
        release.assets = [{ id, name, label, size: 0, state: 'starter' }];
        throw new Error('Upload interrupted');
      }
      release.assets = [{ id, name, label, size: 42, digest: failure === 'digest' ? 'corrupt' : digest, state: 'uploaded' }];
    },
    latestTag: () => latest,
    publish(id, makeLatest) {
      const release = releases.get(id);
      assert(release.draft);
      release.draft = false;
      if (makeLatest) latest = id;
      return release;
    },
  };
}

async function publish(api, artifact, original = () => assert.fail('Unexpected artifact lookup')) {
  const { publishRelease } = await implementation;
  return publishRelease(api, artifact.record, artifact, original);
}

test('three consecutive pushes all publish even when builds complete in reverse order', async () => {
  const api = simulatedGitHub();
  for (const number of [3, 2, 1]) {
    await publish(api, build(number));
    assert.equal(api.latestTag(), 'v1.0.3');
  }
  assert.deepEqual([...api.releases.values()].map(release => release.draft), [false, false, false]);
  assert.equal(api.uploads.length, 3);
});

test('an interrupted upload resumes the same draft with the original build', async () => {
  const api = simulatedGitHub();
  const original = build(1);
  api.failUpload('interrupt');
  await assert.rejects(publish(api, original), /interrupted/);
  const draft = api.findRelease('v1.0.1');
  assert(draft.draft);
  assert.equal(api.latestTag(), 'v1.0.0');
  const rebuilt = build(1, '9');
  rebuilt.record.digest = 'sha256:' + 'c'.repeat(64);
  await publish(api, rebuilt, runId => {
    assert.equal(runId, original.record.runId);
    return original;
  });
  assert.equal(api.findRelease('v1.0.1'), draft);
  assert.equal(draft.draft, false);
  assert.deepEqual(api.uploads, [original.file, original.file]);

  const reused = await publish(api, rebuilt);
  assert.equal(reused.digest, original.record.digest);
  assert.equal(api.uploads.length, 2);
});

test('an upload with a mismatched digest stays a draft and refuses replacement', async () => {
  const api = simulatedGitHub();
  api.failUpload('digest');
  const artifact = build(1);
  await assert.rejects(publish(api, artifact), /asset differs/);
  await assert.rejects(publish(api, artifact), /asset differs/);
  assert(api.findRelease('v1.0.1').draft);
  assert.equal(api.latestTag(), 'v1.0.0');
  assert.equal(api.uploads.length, 1);
});

test('a tag pointing at another commit stops before creating a release', async () => {
  const api = simulatedGitHub();
  api.tags.set('v1.0.1', { type: 'commit', sha: 'c'.repeat(40) });
  await assert.rejects(publish(api, build(1)), /Unexpected target/);
  assert.equal(api.releases.size, 0);
});

test('an existing tag at the expected SHA can resume after draft creation was interrupted', async () => {
  const api = simulatedGitHub();
  api.createTag('v1.0.1', sha);
  await publish(api, build(1));
  assert.equal(api.findRelease('v1.0.1').draft, false);
});

test('a changed published asset fails validation without an upload', async () => {
  const api = simulatedGitHub();
  const artifact = build(1);
  await publish(api, artifact);
  api.findRelease('v1.0.1').assets[0].digest = 'changed';
  await assert.rejects(publish(api, artifact), /asset differs/);
  assert.equal(api.uploads.length, 1);
});
