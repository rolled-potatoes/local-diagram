import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const iconMerge = '428e7fb69a21347d4fe4de0ef4093c7a7592f95e';

export function releaseVersion(sha) {
  if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error('Expected the full push commit SHA');
  const firstParents = execFileSync('git', ['rev-list', '--first-parent', sha], { encoding: 'utf8' });
  const distance = firstParents.trim().split('\n').indexOf(iconMerge);
  if (distance <= 0) throw new Error('Expected a commit after the icon merge on the first-parent path');
  return `1.0.${distance}`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(releaseVersion(process.argv[2]));
}
