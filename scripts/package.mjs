import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import { createDmg } from './dmg.mjs';
import { createIcns } from './icon.mjs';

const pkg = JSON.parse(await readFile('package.json', 'utf8'));
const { productName } = pkg;
const version = process.env.LOCAL_DIAGRAM_BUILD_VERSION ?? pkg.version;
if (!/^1\.0\.[1-9][0-9]*$/.test(version) && version !== pkg.version) {
  throw new Error('Invalid Local Diagram release version');
}
// Test builds compile the automation channel used by tests/native; release builds never do.
const automation = process.argv.includes('--automation');
const sources = (await readdir('macos')).filter(name => name.endsWith('.swift')).map(name => path.join('macos', name));

const appPath = path.resolve('release', productName + '-darwin-arm64', productName + '.app');
const contents = path.join(appPath, 'Contents');
const iconWork = await mkdtemp(path.join(os.tmpdir(), 'local-diagram-icon-'));
try {
  await rm(appPath, { recursive: true, force: true });
  await mkdir(path.join(contents, 'MacOS'), { recursive: true });
  await mkdir(path.join(contents, 'Resources'), { recursive: true });
  execFileSync('swiftc', ['-swift-version', '5', '-O', '-target', 'arm64-apple-macos13.0',
    ...(automation ? ['-D', 'AUTOMATION'] : []),
    '-o', path.join(contents, 'MacOS', productName), ...sources], { stdio: 'inherit' });
  await cp('dist', path.join(contents, 'Resources/dist'), { recursive: true });
  await cp('node_modules/@excalidraw/excalidraw/dist/prod/fonts', path.join(contents, 'Resources/dist/fonts'), { recursive: true });
  await cp(await createIcns('assets/icon.png', iconWork), path.join(contents, 'Resources/icon.icns'));
  const info = {
    CFBundleDevelopmentRegion: 'ko', CFBundleAllowMixedLocalizations: true,
    CFBundleExecutable: productName, CFBundleIdentifier: 'local.planning.diagram-editor',
    CFBundleName: productName, CFBundleDisplayName: productName, CFBundleIconFile: 'icon.icns',
    CFBundlePackageType: 'APPL', CFBundleShortVersionString: version, CFBundleVersion: version,
    CFBundleInfoDictionaryVersion: '6.0', LSMinimumSystemVersion: '13.0', LSApplicationCategoryType: 'public.app-category.productivity',
    NSHighResolutionCapable: true, NSPrincipalClass: 'NSApplication', NSSupportsAutomaticTermination: false,
    CFBundleDocumentTypes: [{ CFBundleTypeName: 'Excalidraw 도식', CFBundleTypeRole: 'Editor',
      LSHandlerRank: 'Alternate', LSItemContentTypes: ['com.excalidraw.scene'] }],
    UTImportedTypeDeclarations: [{ UTTypeIdentifier: 'com.excalidraw.scene', UTTypeDescription: 'Excalidraw scene',
      UTTypeConformsTo: ['public.json'], UTTypeTagSpecification: { 'public.filename-extension': ['excalidraw'] } }],
  };
  const plist = path.join(contents, 'Info.plist');
  await writeFile(plist, JSON.stringify(info));
  execFileSync('plutil', ['-convert', 'xml1', plist]);
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', appPath], { stdio: 'inherit' });
  console.log(appPath);
  if (!automation) await createDmg(appPath, productName, version);
} finally {
  await rm(iconWork, { recursive: true, force: true });
}
