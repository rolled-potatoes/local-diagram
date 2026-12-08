import {launch,dir,appPath,key,preset,panel,draw,state,current,shot,read,choice,log,sleep,exec} from './harness.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
const location = name => path.join(dir,name);
const sample = location('기획 도식.excalidraw');
const working = location('검토 중 도식.excalidraw');
const original = await read(sample);
await fs.copyFile(sample,working);
const {app,page} = await launch();
const openOS = async target => { await exec('open',['-a',appPath,target]); await current(page,target); await idle(); };
const idle = () => page.waitForFunction(()=>!document.querySelector('main').inert && !document.querySelector('dialog').open);
const save = async () => { await key('s'); await state(page,'저장됨'); await idle(); };
const box = () => draw(page,'r',345,525,435,580);
async function choosePath(target) {
  await preset(app,'showSaveDialog',target);
}
async function nativeOpen(target) {
  await preset(app,'showOpenDialog',target);
  await key('o'); await panel(target); await current(page,target); await idle();
}
const title = t => page.locator('dialog[open]').getByRole('heading',{name:t}).waitFor();
function comparable(doc) {
  return doc.elements.map(({id,type,x,y,width,height,startBinding,endBinding,fileId,text})=>({id,type,x,y,width,height,startBinding,endBinding,fileId,text}));
}
function validateOld(doc) {
  for (const item of comparable(original)) {
    const found = comparable(doc).find(e=>e.id===item.id);
    const expected = {...item};
    if (item.type==='text') expected.text=found?.text;
    assert.deepEqual(found,expected);
  }
  assert.deepEqual(Object.keys(doc.files),Object.keys(original.files));
  for (const [id,file] of Object.entries(original.files)) assert.equal(doc.files[id].dataURL,file.dataURL);
}
async function external(target,text) {
  const doc=await read(target);
  const el=doc.elements.find(e=>e.type==='text');
  el.text=text; el.originalText=text; el.version++; el.versionNonce++;
  await fs.writeFile(target,JSON.stringify(doc,null,2));
}
async function clickMenu(label) {
  await app.evaluate(({Menu,BrowserWindow},label)=>{
    const menu=Menu.getApplicationMenu().items.find(i=>i.label==='파일');
    const item=menu.submenu.items.find(i=>i.label===label);
    item.click(undefined,BrowserWindow.getAllWindows()[0]);
  },label);
}
try {
  await nativeOpen(sample);
  await shot(page,'02-open');
  await openOS(working);
  await log('2 PASS native Cmd+O panel, running open -a, Korean/space filenames.');
  await box();
  await page.keyboard.press('Meta+z');
  await page.waitForTimeout(200);
  await box();
  await page.keyboard.press('Delete');
  await fs.access(working);
  await page.keyboard.press('t');
  await page.mouse.click(525,515);
  const input = page.locator('textarea.excalidraw-wysiwyg');
  await input.waitFor();
  const cdp=await page.context().newCDPSession(page);
  await cdp.send('Input.imeSetComposition',{text:'한',selectionStart:1,selectionEnd:1});
  await input.evaluate(el=>el.dispatchEvent(new KeyboardEvent('keydown',{key:'r',code:'KeyR',isComposing:true,bubbles:true})));
  assert.equal(await input.isVisible(),true);
  await cdp.send('Input.insertText',{text:'한글 입력'});
  await page.keyboard.press('Escape');
  await save();
  const edited=await read(working);
  validateOld(edited);
  assert.equal(edited.elements.length,original.elements.length+1);
  assert(edited.elements.some(e=>e.text==='한글 입력'));
  await fs.copyFile(working,location('03-편집 결과.excalidraw'));
  await shot(page,'03-edited');
  await log('3 PASS Cmd+Z, selected shape Delete, disk retained, Chromium Hangul composition and R during composition, persisted elements/positions/bindings/image.');
  await external(working,'외부 검토');
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].blur());
  await sleep(180);
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].focus());
  await page.getByText('디스크의 최신 도식을 열었습니다.').waitFor();
  await idle();
  await shot(page,'04-reloaded');
  await box(); await save();
  const merged=await read(working);
  validateOld(merged);
  assert(merged.elements.some(e=>e.text==='외부 검토'));
  assert.equal(merged.elements.length,edited.elements.length+1);
  await fs.copyFile(working,location('04-교환 결과.excalidraw'));
  await log('4 PASS focus reload, external label and local rectangle, all prior bindings and image verified on disk.');
  await box(); await external(working,'외부 판본');
  const outside=await fs.readFile(working);
  await key('s'); await title('디스크와 내 편집이 모두 변경되었습니다');
  await shot(page,'05-conflict'); await choice(page,'취소'); await idle();
  assert.deepEqual(await fs.readFile(working),outside); await state(page,'미저장');
  const copy=location('05-내 편집 사본.excalidraw');
  await choosePath(copy);
  await key('s'); await choice(page,'내 편집을 다른 이름으로 저장'); await panel(); await current(page,copy); await idle();
  assert.deepEqual(await fs.readFile(working),outside);
  const local=await read(copy);
  await fs.copyFile(copy,location('05-사본 저장 직후.excalidraw'));
  await fs.copyFile(working,location('05-원본 충돌 직후.excalidraw'));
  assert(local.elements.some(e=>e.text==='외부 검토'));
  assert.equal(local.elements.length,merged.elements.length+1);
  await openOS(working); await openOS(copy); await box();
  await external(copy,'폐기 확인');
  await key('s'); await choice(page,'디스크본 열기…'); await choice(page,'취소'); await idle(); await state(page,'미저장');
  await key('s'); await choice(page,'디스크본 열기…'); await choice(page,'폐기하고 열기'); await idle(); await state(page,'저장됨');
  await shot(page,'05-discarded');
  await log('5 PASS conflict cancel byte equality and dirty canvas, separate copy reopened, disk reload cancelled then confirmed.');
  await box();
  for (const action of [()=>key('n'),()=>key('w'),()=>app.evaluate(({app})=>{app.quit();}),()=>exec('open',['-a',appPath,sample])]) {
    await action(); await title('변경 사항을 저장할까요?'); await choice(page,'취소'); await idle(); await state(page,'미저장');
  }
  await key('n'); await choice(page,'저장'); await state(page,'새 문서'); await idle();
  assert.equal((await read(copy)).elements.length,local.elements.length+1);
  await openOS(copy);
  const broken=location('깨진 장면.excalidraw');
  await fs.writeFile(broken,'{broken');
  await box(); await exec('open',['-a',appPath,broken]); await choice(page,'폐기');
  await title('파일 작업을 완료하지 못했습니다');
  assert((await page.locator('#detail').innerText()).normalize().includes('깨진 장면'));
  await shot(page,'06-invalid'); await choice(page,'확인'); await idle(); await current(page,copy); await state(page,'미저장');
  const locked=location('쓰기 제한'); await fs.mkdir(locked,{recursive:true});
  const denied=path.join(locked,'권한 시험.excalidraw');
  await fs.copyFile(sample,denied);
  const unchanged=await fs.readFile(denied);
  await fs.chmod(locked,0o555);
  try {
    // Inject only the chosen path to exercise a write denied after a save panel returns.
    await app.evaluate(({dialog},target)=>{
      const prev=dialog.showSaveDialog;
      dialog.showSaveDialog=async()=>{dialog.showSaveDialog=prev;return {canceled:false,filePath:target};};
    },denied);
    await clickMenu('다른 이름으로 저장…');
    await title('파일 작업을 완료하지 못했습니다'); assert((await page.locator('#detail').innerText()).normalize().includes(denied));
    await shot(page,'06-permission'); await choice(page,'확인'); await idle();
    assert.deepEqual(await fs.readFile(denied),unchanged); await state(page,'미저장');
  } finally { await fs.chmod(locked,0o755); }
  const moved=location('06-이동된 원본.excalidraw');
  await fs.rename(copy,moved);
  const rescued=location('06-복구 사본.excalidraw');
  await choosePath(rescued); await key('s'); await title('현재 경로에서 파일을 찾을 수 없습니다');
  await choice(page,'다른 이름으로 저장…'); await panel(); await current(page,rescued); await idle();
  assert.equal((await read(rescued)).elements.length,(await read(moved)).elements.length+1);
  await log('6 PASS new/open/close/quit cancel, save-then-replace, malformed document, real EACCES at selected destination, moved file saved separately.');
  const base='휴지통 검증 '+path.basename(dir);
  const trashTarget=location(base+'.excalidraw'), neighbor=location(base+' 2.excalidraw');
  await fs.copyFile(sample,trashTarget); await fs.copyFile(sample,neighbor);
  await openOS(trashTarget); await box();
  const trash=()=>clickMenu('파일을 휴지통으로 이동…');
  await trash(); await shot(page,'07-trash'); await choice(page,'취소'); await idle(); await state(page,'미저장');
  assert.deepEqual(await fs.readFile(trashTarget),await fs.readFile(neighbor));
  await exec('chflags',['uchg',trashTarget]);
  try {
    await trash(); await choice(page,'편집 폐기 및 이동'); await title('파일 작업을 완료하지 못했습니다');
    assert((await page.locator('#detail').innerText()).normalize().includes(path.basename(trashTarget)));
    await shot(page,'07-failed'); await choice(page,'확인'); await idle();
  } finally { await exec('chflags',['nouchg',trashTarget]); }
  await trash(); await choice(page,'편집 폐기 및 이동'); await state(page,'새 문서');
  await assert.rejects(fs.access(trashTarget),{code:'ENOENT'}); await fs.access(neighbor);
  await exec('osascript',['-e','on run argv','-e','set n to item 1 of argv','-e','set dest to POSIX file (item 2 of argv) as alias','-e','tell application "Finder"','-e','repeat 50 times','-e','if exists item n of trash then exit repeat','-e','delay 0.1','-e','end repeat','-e','move (item n of trash) to dest','-e','end tell','-e','end run',path.basename(trashTarget),dir]);
  assert.deepEqual(await fs.readFile(trashTarget),await fs.readFile(neighbor));
  await openOS(trashTarget); await shot(page,'07-restored');
  await log('7 PASS trash cancel, immutable-file OS failure, only selected file removed, Finder Trash restored and reopened, neighbor bytes equal.');
} catch(e) {
  console.error(e);
  await shot(page,'failure-documents').catch(()=>{});
  await app.evaluate(({app})=>app.exit(1)).catch(()=>{});
  throw e;
} finally { await app.close().catch(()=>{}); }
