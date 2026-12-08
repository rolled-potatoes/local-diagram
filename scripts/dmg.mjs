import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rename, rm, symlink } from 'node:fs/promises';
import path from 'node:path';

export async function createDmg(appPath, productName, version) {
  const release = path.dirname(path.dirname(appPath));
  const name = productName.replaceAll(' ', '-') + '-' + version + '-arm64.dmg';
  const staging = await mkdtemp(path.join(release, '.dmg-'));
  try {
    const volume = path.join(staging, 'volume');
    const image = path.join(staging, name);
    await mkdir(volume);
    execFileSync('ditto', [appPath, path.join(volume, path.basename(appPath))]);
    await symlink('/Applications', path.join(volume, 'Applications'));
    execFileSync('hdiutil', ['create', '-volname', productName, '-fs', 'HFS+',
      '-srcfolder', volume, '-format', 'UDZO', image], { stdio: 'inherit' });
    execFileSync('hdiutil', ['verify', image], { stdio: 'inherit' });
    const destination = path.join(release, name);
    await rename(image, destination);
    console.log(destination);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}
