// Native end-to-end checks for the WKWebView build.
//   npm run build:automation
//   EVIDENCE_DIR=/private/tmp/<folder> node tests/native.mjs
// Uses real keys, mouse drags, macOS file panels, Launch Services and the Trash.
// Typing Hangul switches the keyboard input source to 2-Set Korean and back to ABC.
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { launch, dir, appPath, exec, osa, input, log, read, sleep, savePanel, openPanel, cancelPanel, sheet } from './harness.mjs';

const fixture = 'verification/evidence/01-원본.excalidraw';
const at = name => path.join(dir, name);
const bytes = file => fs.readFile(file);
const korean = 'com.apple.inputmethod.Korean.2SetKorean';
const abc = 'com.apple.keylayout.ABC';
const fields = ({ id, type, x, y, width, height, startBinding, endBinding, fileId, text }) =>
  ({ id, type, x, y, width, height, startBinding, endBinding, fileId, text });
const live = doc => doc.elements.filter(element => !element.isDeleted);

async function external(file, text) {
  const doc = await read(file);
  const label = doc.elements.find(element => element.type === 'text');
  label.text = label.originalText = text;
  label.version += 1;
  label.versionNonce += 1;
  await fs.writeFile(file, JSON.stringify(doc, null, 2));
}
function keepsOriginal(doc, original) {
  for (const element of live(original)) {
    const saved = doc.elements.find(item => item.id === element.id);
    assert(saved, 'original element ' + element.id + ' kept');
    const { text, ...rest } = fields(saved);
    const { text: _, ...expected } = fields(element);
    assert.deepEqual(rest, expected);
  }
  for (const [id, file] of Object.entries(original.files)) assert.equal(doc.files[id].dataURL, file.dataURL);
}
async function hangul(app, x, y, { saveWhileComposing = false } = {}) {
  await input('source', abc);
  await app.key('t');
  await app.click(x, y);
  await app.eval(`await new Promise(r => { const t = setInterval(() => { if (document.querySelector('textarea.excalidraw-wysiwyg')) { clearInterval(t); r(); } }, 30); })`);
  await input('source', korean);
  try {
    // ㅎ ㅏ ㄴ ㄱ ㅡ ㄹ on the 2-Set layout.
    await app.keyCodes([5, 40, 1, 15, 46, 3]);
    await sleep(250);
    if (saveWhileComposing) {
      // ㄹ is still being composed: Cmd+S must stay with the input method, not start a save.
      await app.key('s', 'command');
      await sleep(600);
      assert.equal(await osa('tell application "System Events" to tell process "Local Diagram" to exists sheet 1 of window 1'), 'false');
      assert.equal(await app.eval(`return document.querySelector('dialog').open`), false);
    }
    const value = await app.eval(`return document.querySelector('textarea.excalidraw-wysiwyg').value`);
    assert.equal(value, '한글');
  } finally {
    await input('source', abc);
  }
  await app.keyCodes([53]);
  await sleep(200);
}
const refocus = async app => {
  await osa('tell application "Finder" to activate');
  await sleep(400);
  await app.front();
};

await fs.mkdir(dir, { recursive: true });
for (const name of ['00-Finder 열기.excalidraw', '02-열기 시험.excalidraw', '03-편집 결과.excalidraw']) await fs.copyFile(fixture, at(name));
const original = await read(fixture);

// 1. Launch Services opens a document into a cold app.
{
  await exec('open', ['-a', appPath, at('00-Finder 열기.excalidraw')]);
  let title = '';
  for (let i = 0; i < 80 && !title.includes('00-Finder 열기'); i++) {
    await sleep(150);
    title = await osa('tell application "System Events" to if exists process "Local Diagram" then tell process "Local Diagram" to if exists window 1 then return name of window 1').catch(() => '');
  }
  assert(title.normalize().includes('00-Finder 열기'), 'cold open title: ' + title);
  await osa('tell application "System Events" to tell process "Local Diagram" to set frontmost to true', 'tell application "System Events" to keystroke "q" using {command down}');
  for (let i = 0; i < 50 && (await exec('pgrep', ['-f', appPath + '/Contents/MacOS']).then(() => true, () => false)); i++) await sleep(100);
  await log('1 PASS cold launch through open -a with a Korean/space filename; window title ' + JSON.stringify(title.normalize()) + '; clean Cmd+Q quit.');
}

const app = await launch();
try {
  // 2. Offline editor: only bundled assets, new drawing with Hangul, native save panel.
  const remote = await app.eval(`return performance.getEntriesByType('resource').map(r => r.name).filter(n => !n.startsWith('diagram://editor/'))`);
  assert.deepEqual(remote, []);
  const fonts = await app.eval(`await document.fonts.ready; return [...document.fonts].filter(f => f.status === 'loaded').map(f => f.family)`);
  assert(fonts.length > 0, 'bundled fonts loaded');
  const remoteFetch = await app.eval(`return await fetch('https://example.com/').then(() => 'loaded', () => 'blocked')`);
  assert.equal(remoteFetch, 'blocked');
  // A just-launched window can take a moment to become key; let activation settle before the first drag.
  await app.front();
  await sleep(700);
  await app.key('r');
  await app.drag(420, 320, 600, 440);
  await app.state('미저장');
  await hangul(app, 760, 380, { saveWhileComposing: true });
  // The image tool goes through the page's file input, answered by a native open panel.
  await fs.copyFile('assets/icon.png', at('삽입 이미지.png'));
  await app.key('9');
  await openPanel(at('삽입 이미지.png'));
  await sleep(800);
  await app.click(560, 600);
  await app.eval(`await new Promise(r => { const t = setInterval(() => { if (document.title.startsWith('●')) { clearInterval(t); r(); } }, 30); })`);
  await app.key('s', 'command');
  await savePanel(dir, '01-새 도식.excalidraw');
  await app.state('저장됨');
  const created = await read(at('01-새 도식.excalidraw'));
  assert.deepEqual(live(created).map(e => e.type).sort(), ['image', 'rectangle', 'text']);
  assert.equal(Object.keys(created.files).length, 1);
  assert(created.elements.some(e => e.text === '한글'));
  await app.shot('01-new');
  await log('2 PASS bundled-only resources ' + JSON.stringify(remote) + ', fonts ' + JSON.stringify([...new Set(fonts)]) + `; remote fetch ${remoteFetch}; R drag, 2-Set Korean key codes produced 한글 and Cmd+S during composition started no save; image tool inserted a PNG through the native open panel; Cmd+S native panel saved rectangle, text and image.`);

  // 3. Open with Launch Services into a new tab, edit and save in place.
  await exec('open', ['-a', appPath, at('03-편집 결과.excalidraw')]);
  await app.current(at('03-편집 결과.excalidraw'));
  await app.unlocked();
  assert.equal((await app.tabs()).length, 2);
  await app.key('r');
  await app.drag(380, 560, 470, 620);
  await hangul(app, 760, 600);
  await app.state('미저장');
  await app.key('s', 'command');
  await app.state('저장됨');
  const edited = await read(at('03-편집 결과.excalidraw'));
  keepsOriginal(edited, original);
  assert.equal(live(edited).length, live(original).length + 2);
  await app.shot('03-edited');
  await log('3 PASS running-app open -a added a tab; rectangle and Hangul label saved in place; original IDs, bounds, bindings and image data kept.');

  // 4. Cmd+O reaches the native panel (not Excalidraw's own handler); Cmd+W closes a clean tab.
  await app.key('o', 'command');
  await openPanel(at('02-열기 시험.excalidraw'));
  await app.current(at('02-열기 시험.excalidraw'));
  await app.unlocked();
  assert.equal((await app.tabs()).length, 3);
  await app.key('o', 'command');
  await cancelPanel();
  await app.unlocked();
  await app.key('r');
  await app.drag(380, 660, 450, 700);
  await app.state('미저장');
  await app.key('w', 'command');
  assert.equal(await app.question(), '변경 사항을 저장할까요?');
  await app.choose('취소');
  await app.unlocked();
  assert.equal((await app.tabs()).length, 3);
  await app.key('w', 'command');
  await app.question();
  await app.choose('폐기');
  await app.unlocked();
  assert.equal((await app.tabs()).length, 2);
  assert.deepEqual(await bytes(at('02-열기 시험.excalidraw')), await bytes(fixture));
  await log('4 PASS Cmd+O native open panel added a tab, a cancelled panel changed nothing; Cmd+W on an unsaved tab asked first, cancel kept it, discard closed it without writing.');

  // 4b. Page downloads (library and image export) are saved through a native save panel.
  await app.eval(`const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['{"type":"excalidrawlib"}'])); a.download = '라이브러리.excalidrawlib'; document.body.append(a); a.click(); a.remove();`);
  await savePanel(dir, '07-라이브러리.excalidrawlib');
  for (let i = 0; i < 40 && !(await fs.access(at('07-라이브러리.excalidrawlib')).then(() => true, () => false)); i++) await sleep(100);
  assert.equal(await fs.readFile(at('07-라이브러리.excalidrawlib'), 'utf8'), '{"type":"excalidrawlib"}');
  await log('4b PASS an in-page download link was saved through the native save panel with the exact bytes.');

  // 5. External change is picked up on focus, then local edits are saved on top of it.
  await fs.copyFile(at('03-편집 결과.excalidraw'), at('04-교환 결과.excalidraw'));
  await exec('open', ['-a', appPath, at('04-교환 결과.excalidraw')]);
  await app.current(at('04-교환 결과.excalidraw'));
  await app.unlocked();
  await external(at('04-교환 결과.excalidraw'), '외부 검토');
  await refocus(app);
  await app.eval(`await new Promise(r => { const t = setInterval(() => { if (document.querySelector('#notice').textContent) { clearInterval(t); r(); } }, 30); })`);
  assert.equal(await app.text('#notice'), '디스크의 최신 도식을 열었습니다.');
  await app.shot('04-reloaded');
  await app.unlocked();
  await app.key('r');
  await app.drag(620, 560, 700, 620);
  await app.key('s', 'command');
  await app.state('저장됨');
  const exchanged = await read(at('04-교환 결과.excalidraw'));
  assert(exchanged.elements.some(e => e.text === '외부 검토'));
  assert.equal(live(exchanged).length, live(edited).length + 1);
  await log('5 PASS focus reloaded the external label change with a notice; a local rectangle was saved on top of it.');

  // 6. Conflict: cancel keeps both sides; then save my edits as a separate copy.
  await app.key('r');
  await app.drag(380, 660, 450, 700);
  await app.state('미저장');
  await external(at('04-교환 결과.excalidraw'), '외부 재검토');
  const externalBytes = await bytes(at('04-교환 결과.excalidraw'));
  await app.key('s', 'command');
  assert.equal(await app.question(), '디스크와 내 편집이 모두 변경되었습니다');
  await app.shot('05-conflict');
  await app.choose('취소');
  await app.unlocked();
  assert.deepEqual(await bytes(at('04-교환 결과.excalidraw')), externalBytes);
  assert.equal(await app.text('#state'), '미저장');
  await app.key('s', 'command');
  await app.question();
  await app.choose('내 편집을 다른 이름으로 저장');
  await savePanel(dir, '05-사본.excalidraw');
  await app.current(at('05-사본.excalidraw'));
  await app.state('저장됨');
  assert.deepEqual(await bytes(at('04-교환 결과.excalidraw')), externalBytes);
  const copy = await read(at('05-사본.excalidraw'));
  assert.equal(live(copy).length, live(exchanged).length + 1);
  await log('6 PASS conflict cancel kept the external bytes and the unsaved canvas; my edits went to a separate copy while the external file stayed byte-equal.');

  // 7. Trash moves only the selected file; restore it from the Trash afterwards.
  const neighbor = await bytes(at('04-교환 결과.excalidraw'));
  await app.eval(`desktop.command('trash')`);
  assert.equal(await app.question(), '이 파일을 휴지통으로 이동할까요?');
  await app.choose('취소');
  await app.unlocked();
  await fs.access(at('05-사본.excalidraw'));
  await app.eval(`desktop.command('trash')`);
  await app.question();
  await app.choose('휴지통으로 이동');
  await app.unlocked();
  await assert.rejects(fs.access(at('05-사본.excalidraw')));
  assert.deepEqual(await bytes(at('04-교환 결과.excalidraw')), neighbor);
  // Restore through Finder, which owns the Trash.
  const restoreFolder = at('휴지통 복원');
  await fs.mkdir(restoreFolder, { recursive: true });
  const moved = await osa('tell application "Finder"',
    'set found to (every item of trash whose name starts with "05-")',
    'if (count of found) is 0 then return 0',
    'move found to (POSIX file ' + JSON.stringify(restoreFolder) + ' as alias)',
    'return count of found', 'end tell');
  assert(Number(moved) > 0, 'file found in the Trash');
  const restored = (await fs.readdir(restoreFolder)).sort().at(-1);
  await fs.rename(path.join(restoreFolder, restored), at('05-사본 (휴지통에서 복원).excalidraw'));
  assert.deepEqual(await read(at('05-사본 (휴지통에서 복원).excalidraw')), copy);
  await log('7 PASS trash cancel kept the file; confirm moved only the selected file to the Trash; restored through Finder with matching bytes.');

  // 8. Excalidraw's Copy as PNG reaches the system clipboard (Shift+Option+C).
  await app.key('a', 'command');
  await app.key('c', 'shift', 'option');
  await sleep(800);
  const clipboard = await osa('clipboard info');
  assert.match(clipboard, /PNGf/);
  await log('8 PASS Copy as PNG wrote an image to the clipboard: ' + clipboard.slice(0, 80));

  // 9. A malformed document is rejected without touching the open tabs.
  await app.keyCodes([53]);
  const before = await app.tabs();
  await fs.writeFile(at('06-깨진 도식.excalidraw'), '{"type":"excalidraw","elements":');
  await exec('open', ['-a', appPath, at('06-깨진 도식.excalidraw')]);
  assert.equal(await app.question(), '파일 작업을 완료하지 못했습니다');
  assert((await app.text('#detail')).normalize().includes('06-깨진 도식.excalidraw'));
  await app.shot('06-invalid');
  await app.choose('확인');
  await app.unlocked();
  assert.deepEqual(await app.tabs(), before);
  await log('9 PASS malformed document showed its path in an error and left the open tabs unchanged.');

  // 10. A real EACCES on save keeps the disk bytes and the edits; saving works after permissions return.
  const locked = at('권한 시험');
  await fs.mkdir(locked, { recursive: true });
  await fs.copyFile(fixture, path.join(locked, '저장 시험.excalidraw'));
  const lockedFile = path.join(locked, '저장 시험.excalidraw');
  await exec('open', ['-a', appPath, lockedFile]);
  await app.current(lockedFile);
  await app.unlocked();
  await app.key('r');
  await app.drag(400, 640, 470, 690);
  await app.state('미저장');
  await fs.chmod(locked, 0o555);
  try {
    await app.key('s', 'command');
    assert.equal(await app.question(), '파일 작업을 완료하지 못했습니다');
    assert.match(await app.text('#detail'), /Permission denied/);
    await app.shot('06-permission');
    await app.choose('확인');
    await app.unlocked();
    assert.deepEqual(await bytes(lockedFile), await bytes(fixture));
    assert.equal(await app.text('#state'), '미저장');
  } finally {
    await fs.chmod(locked, 0o755);
  }
  await app.key('s', 'command');
  await app.state('저장됨');
  assert.equal(live(await read(lockedFile)).length, live(original).length + 1);
  await log('10 PASS EACCES on save showed the error, kept disk bytes and the unsaved canvas; the save succeeded after restoring permissions.');

  // 11. Quit with unsaved changes asks first; cancel keeps the app, discard quits.
  await app.keyCodes([53]);
  await app.key('r');
  await app.drag(500, 660, 560, 700);
  await app.state('미저장');
  await app.key('q', 'command');
  assert.equal(await app.question(), '변경 사항을 저장할까요?');
  await app.shot('06-quit');
  await app.choose('취소');
  await app.unlocked();
  assert.equal(app.child.exitCode, null);
  await app.key('q', 'command');
  await app.question();
  await app.choose('폐기');
  const code = await Promise.race([app.exited, sleep(5000).then(() => 'running')]);
  assert.equal(code, 0);
  await log('11 PASS Cmd+Q with unsaved edits asked first; cancel kept the app running; discard quit with exit code 0.');
} finally {
  await input('source', abc).catch(() => {});
  await app.quit();
}

// 12. If the editor's web process dies, the app explains it and quits instead of hanging.
{
  const webContent = async () => (await exec('pgrep', ['-f', 'com.apple.WebKit.WebContent']).then(r => r.stdout, () => '')).trim().split('\n').filter(Boolean);
  const before = new Set(await webContent());
  const crashed = await launch();
  try {
    const mine = (await webContent()).filter(pid => !before.has(pid));
    assert.equal(mine.length, 1, 'one new WebContent process');
    process.kill(Number(mine[0]), 'SIGKILL');
    await sleep(1000);
    const text = await osa('tell application "System Events" to tell process "Local Diagram" to return value of static text 1 of window 1');
    assert.equal(text, '편집기 프로세스가 종료되었습니다');
    await osa('tell application "System Events" to tell process "Local Diagram" to click button 1 of window 1');
    const code = await Promise.race([crashed.exited, sleep(5000).then(() => 'running')]);
    assert.equal(code, 0);
    await log('12 PASS killing the WebContent process showed "' + text + '" and the app quit with exit code 0.');
  } finally {
    await crashed.quit();
  }
}
