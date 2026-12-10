import { execFileSync } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

// macOS iconset sizes: each base size plus its @2x variant.
const sizes = [16, 32, 128, 256, 512];

export async function createIcns(source, workdir) {
  const iconset = path.join(workdir, 'icon.iconset');
  await mkdir(iconset, { recursive: true });
  for (const size of sizes) {
    for (const scale of [1, 2]) {
      const pixels = String(size * scale);
      const name = 'icon_' + size + 'x' + size + (scale === 2 ? '@2x' : '') + '.png';
      execFileSync('sips', ['-z', pixels, pixels, source, '--out', path.join(iconset, name)], { stdio: 'ignore' });
    }
  }
  const icns = path.join(workdir, 'icon.icns');
  execFileSync('iconutil', ['-c', 'icns', iconset, '-o', icns]);
  return icns;
}
