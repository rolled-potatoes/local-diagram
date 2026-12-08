import {dir,exec,log,sleep,appPath} from './harness.mjs';
import path from 'node:path';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {fileURLToPath} from 'node:url';

const bundle=process.argv[2] || appPath;
const sample=path.join(dir,'기획 도식.excalidraw');
const edited=path.join(dir,'03-편집 결과.excalidraw');
const osa=async (lines,args=[]) => (await exec('osascript',[...lines.flatMap(line=>['-e',line]),...args])).stdout.trim();
const info=[];
async function observe(file) {
  for(let i=0;i<35;i++) {
    const result=await osa(['tell application "System Events" to tell process "Local Diagram" to return {name of window 1, value of attribute "AXDocument" of window 1}']).catch(()=>null);
    const url=result?.match(/file:\/\/.+$/)?.[0];
    if ((!file && result?.includes('제목 없음')) || (file && url && (await fs.realpath(fileURLToPath(url))).normalize()===(await fs.realpath(file)).normalize())) {
      info.push(result); return;
    }
    await sleep(150);
  }
  assert.fail('Expected Finder document '+file);
}
async function close() {
  await osa(['tell application id "local.planning.diagram-editor" to quit']);
  for(let i=0;i<35;i++) {
    if((await osa(['tell application "System Events" to return exists process "Local Diagram"']))==='false') return;
    await sleep(100);
  }
  assert.fail('App did not quit');
}
async function openWith() {
  await exec('open',['-R',sample]);
  await osa(['tell application "Finder" to activate','tell application "System Events" to tell process "Finder"',
    'click menu bar item "파일" of menu bar 1','delay 0.25',
    'set subItem to menu item "다음으로 열기" of menu 1 of menu bar item "파일" of menu bar 1',
    'perform action "AXPress" of subItem','delay 0.6',
    'click (first menu item of menu 1 of subItem whose name starts with "Local Diagram")','end tell']);
  await observe(sample);
}
await osa(['on run argv','set bundle to POSIX file (item 1 of argv) as alias','tell application "Finder" to open bundle','end run'],[bundle]);
await observe(null); await close();
await exec('open',['-a',bundle,edited]); await observe(edited);
await exec('open',['-a',bundle,sample]); await observe(sample);
await exec('open',['-a',bundle,edited]); await observe(edited);
await openWith(); await close();
await openWith(); await close();
await fs.writeFile(path.join(dir,'02-finder.json'),JSON.stringify({bundle,observations:info},null,2));
await log('1/2/3 PASS Finder launch; cold and warm open -a; actual Finder File > Open With cold and warm; AXDocument file URLs verified including edited scene.');
