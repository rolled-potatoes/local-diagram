import { packager } from '@electron/packager';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import { createDmg } from './dmg.mjs';
import { createIcns } from './icon.mjs';

const pkg = JSON.parse(await readFile('package.json', 'utf8'));
const staging = await mkdtemp(path.join(os.tmpdir(), 'local-diagram-build-'));
const iconWork = await mkdtemp(path.join(os.tmpdir(), 'local-diagram-icon-'));
try {
  await cp('dist', path.join(staging, 'dist'), { recursive: true });
  await cp('node_modules/@excalidraw/excalidraw/dist/prod/fonts', path.join(staging, 'dist/fonts'), { recursive: true });
  await cp('desktop', path.join(staging, 'desktop'), { recursive: true });
  const icon = await createIcns('assets/icon.png', iconWork);
  const { name, productName, main } = pkg;
  const version = process.env.LOCAL_DIAGRAM_BUILD_VERSION ?? pkg.version;
  if (!/^1\.0\.[1-9][0-9]*$/.test(version) && version !== pkg.version) {
    throw new Error('Invalid Local Diagram release version');
  }
  await writeFile(path.join(staging, 'package.json'), JSON.stringify({ name, productName, version, main }));
  const [out] = await packager({ dir: staging, name: productName, out: 'release', platform: 'darwin', arch: 'arm64',
    electronVersion: pkg.devDependencies.electron, icon, appBundleId: 'local.planning.diagram-editor', overwrite: true, prune: false,
    extendInfo: { CFBundleDocumentTypes: [{ CFBundleTypeName: 'Excalidraw 도식', CFBundleTypeRole: 'Editor',
      LSHandlerRank: 'Alternate', LSItemContentTypes: ['com.excalidraw.scene'] }],
      UTImportedTypeDeclarations: [{ UTTypeIdentifier: 'com.excalidraw.scene', UTTypeDescription: 'Excalidraw scene',
        UTTypeConformsTo: ['public.json'], UTTypeTagSpecification: { 'public.filename-extension': ['excalidraw'] } }] } });
  const appPath = path.join(out, productName + '.app');
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', appPath], { stdio: 'inherit' });
  console.log(appPath);
  await createDmg(appPath, productName, version);
} finally {
  await rm(staging, { recursive: true, force: true });
  await rm(iconWork, { recursive: true, force: true });
}
