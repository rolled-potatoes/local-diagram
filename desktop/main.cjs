const { app, BrowserWindow, dialog, ipcMain, Menu, net, protocol, session, shell } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const disk = require('./files.cjs');
const { editorOrigin, allowClipboardWrite } = require('./clipboard-permissions.cjs');

protocol.registerSchemesAsPrivileged([{ scheme: 'diagram', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }]);
const origin = editorOrigin;
const filters = [{ name: 'Excalidraw 도식', extensions: ['excalidraw'] }];
let win, ready = false, busy = false, closing = false, requestID = 0;
let documentID = 1, untitledNumber = 1;
let active = { id: documentID, title: '제목 없음', file: null, original: null, placeholder: true };
const documents = [active];
const requests = new Map();
const queue = [];

function editor(name, ...args) {
  return new Promise((resolve, reject) => {
    const id = ++requestID;
    requests.set(id, { resolve, reject });
    win.webContents.send('editor-request', id, name, args);
  });
}

function trusted(event) {
  return win && event.sender === win.webContents && event.senderFrame === win.webContents.mainFrame && event.senderFrame.url.startsWith(origin + '/');
}
ipcMain.on('editor-response', (event, id, answer) => {
  if (!trusted(event)) return;
  const request = requests.get(id);
  if (!request) return;
  requests.delete(id);
  if (answer.error) request.reject(new Error(answer.error));
  else request.resolve(answer.value);
});
ipcMain.on('editor-ready', event => {
  if (!trusted(event)) return;
  ready = true;
  pump();
});
const menuCommands = new Set(['new', 'open', 'save', 'copy', 'trash']);
ipcMain.on('document-command', (event, name, id) => {
  if (!trusted(event) || busy) return;
  if (menuCommands.has(name)) enqueue(name);
  else if (['select-tab', 'close-tab'].includes(name) && documents.some(doc => doc.id === id)) enqueue(name, id);
});

const cancel = ['cancel', '취소'];
const ask = (title, detail, ...choices) => editor('ask', title, detail, [cancel, ...choices]);
function errorAt(location, err) {
  return new Error(location + '\n' + err.message, { cause: err });
}

async function replace(doc, target, bytes) {
  if (target && bytes === null) throw errorAt(target, new Error('파일을 찾을 수 없습니다.'));
  try {
    await editor('replace', doc.id, bytes?.toString('utf8') ?? null);
  } catch (error) { throw errorAt(target || '새 도식', error); }
  doc.file = target;
  doc.original = bytes;
  doc.placeholder = false;
}

async function syncTabs() {
  win.setRepresentedFilename(active.file || '');
  await editor('tabs', documents.map(({ id, file, title }) => ({ id, file, title })), active.id);
}

async function activate(doc) {
  if (doc === active) return;
  await editor('select', doc.id);
  active = doc;
}

async function addDocument(target = null, bytes = null, placeholder = false) {
  const doc = { id: ++documentID, title: target ? null : `제목 없음 ${++untitledNumber}` };
  await replace(doc, target, bytes);
  doc.placeholder = placeholder;
  documents.push(doc);
  await activate(doc);
  return doc;
}

async function findOpen(target) {
  const exact = documents.find(doc => doc.file === target);
  if (exact) return exact;
  const candidates = documents.filter(doc => doc.file);
  if (!candidates.length) return;
  let identity;
  try {
    identity = await fs.stat(target);
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  for (const doc of candidates) {
    try {
      const candidate = await fs.stat(doc.file);
      if (identity.dev === candidate.dev && identity.ino === candidate.ino) return doc;
    } catch (error) {
      // An inaccessible background document must not prevent other file operations.
      if (!['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM'].includes(error.code)) throw error;
    }
  }
}

async function openFile(target) {
  const existing = await findOpen(target);
  if (existing) {
    await activate(existing);
    await syncTabs();
    return reconcile(existing);
  }
  const bytes = await disk.read(target);
  if (active.placeholder && !await editor('dirty', active.id)) await replace(active, target, bytes);
  else await addDocument(target, bytes);
}

async function chooseDestination(doc, copy) {
  const { file } = doc;
  const defaultPath = file
    ? path.join(path.dirname(file), path.basename(file, path.extname(file)) + ' 사본.excalidraw')
    : doc.title + '.excalidraw';
  const { filePath, canceled } = await dialog.showSaveDialog(win, { title: copy ? '다른 이름으로 저장' : '도식 저장', defaultPath, filters });
  if (canceled || !filePath) return null;
  if (path.extname(filePath).toLowerCase() !== '.excalidraw') throw errorAt(filePath, new Error('.excalidraw 확장자를 사용하세요.'));
  const opened = await findOpen(filePath);
  if (opened) {
    const message = opened === doc ? '현재 문서와 다른 사본 위치를 선택하세요.' : '다른 탭에서 열려 있는 파일입니다. 다른 위치를 선택하세요.';
    throw errorAt(filePath, new Error(message));
  }
  return filePath;
}
async function save(doc, copy = false) {
  const { file, original } = doc;
  const target = file && !copy ? file : await chooseDestination(doc, copy);
  if (!target) return false;
  const expected = target === file ? original : await disk.read(target);
  const content = await editor('snapshot', doc.id);
  const bytes = Buffer.from(content);
  let written;
  try { written = await disk.write(target, expected, bytes); } catch (error) { throw errorAt(target, error); }
  if (written) {
    doc.file = target;
    doc.original = bytes;
    doc.placeholder = false;
    await editor('saved', doc.id, content);
    return true;
  }
  if (target === file) return reconcile(doc, true);
  throw errorAt(target, new Error('저장 중 대상 파일이 바뀌었습니다. 다시 위치를 선택하세요.'));
}

async function reconcile(doc, saving = false) {
  const { file, original } = doc;
  if (!file) return false;
  const current = await disk.read(file);
  if (disk.matches(current, original)) return false;
  if (current === null) {
    const answer = await ask('현재 경로에서 파일을 찾을 수 없습니다', file, ['copy', '다른 이름으로 저장…']);
    return answer === 'copy' && save(doc, true);
  }
  if (!await editor('dirty', doc.id)) {
    await replace(doc, file, current);
    await editor('notice', '디스크의 최신 도식을 열었습니다.');
    return saving;
  }
  const answer = await ask('디스크와 내 편집이 모두 변경되었습니다', file,
    ['copy', '내 편집을 다른 이름으로 저장'], ['disk', '디스크본 열기…']);
  if (answer === 'copy') return save(doc, true);
  if (answer === 'disk' && await ask('내 편집을 폐기하고 디스크본을 열까요?', file, ['discard', '폐기하고 열기']) === 'discard') {
    await replace(doc, file, await disk.read(file));
    await editor('notice', '디스크의 최신 도식을 열었습니다.');
  }
  return false;
}

async function mayLeave(doc) {
  if (!await editor('dirty', doc.id)) return true;
  const answer = await ask('변경 사항을 저장할까요?', doc.file || doc.title, ['discard', '폐기'], ['save', '저장']);
  return answer === 'discard' || (answer === 'save' && await save(doc));
}

async function removeDocument(doc) {
  const index = documents.indexOf(doc);
  const wasActive = doc === active;
  if (wasActive) {
    const next = documents[index + 1] || documents[index - 1];
    if (next) await activate(next);
    else await addDocument(null, null, true);
  }
  documents.splice(index, 1);
  await editor('remove', doc.id);
  if (wasActive && active.file) {
    await syncTabs();
    await reconcile(active);
  }
}

async function run(name, target) {
  const doc = active;
  const { file, original } = doc;
  if (name === 'open') {
    if (target) return openFile(target);
    const { filePaths, canceled } = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'], filters });
    if (!canceled) queue.unshift(...filePaths.map(path => ({ name: 'open', target: path })));
  } else if (name === 'new') {
    await addDocument();
  } else if (name === 'select-tab') {
    const selected = documents.find(item => item.id === target);
    if (selected && selected !== active) {
      await activate(selected);
      await syncTabs();
      await reconcile(selected);
    }
  } else if (name === 'focus') {
    await reconcile(doc);
  } else if (name === 'save' || name === 'copy') {
    await save(doc, name === 'copy');
  } else if (name === 'trash' && file) {
    const dirty = await editor('dirty', doc.id);
    const detail = dirty ? file + '\n저장하지 않은 캔버스 편집도 폐기합니다.' : file;
    const answer = await ask('이 파일을 휴지통으로 이동할까요?', detail, ['trash', dirty ? '편집 폐기 및 이동' : '휴지통으로 이동']);
    if (answer === 'trash') {
      const current = await disk.read(file);
      if (!current) throw errorAt(file, new Error('파일을 찾을 수 없습니다.'));
      if (!disk.matches(current, original)) return reconcile(doc);
      try { await shell.trashItem(file); } catch (error) { throw errorAt(file, error); }
      await removeDocument(doc);
      await editor('notice', '파일을 휴지통으로 이동했습니다.');
    }
  } else if (name === 'close-tab') {
    const selected = target === undefined ? doc : documents.find(item => item.id === target);
    if (selected && await mayLeave(selected)) await removeDocument(selected);
  } else if (name === 'close') {
    for (const item of [doc, ...documents.filter(item => item !== doc)]) {
      if (!await mayLeave(item)) return;
    }
    closing = true;
    win.close();
  }
}

function enqueue(name, target) {
  if (closing || (name === 'focus' && (busy || !ready)) || (name === 'close' && queue.some(item => item.name === 'close'))) return;
  queue.push({ name, target });
  pump();
}
async function pump() {
  if (!ready || busy || closing) return;
  busy = true;
  try {
    while (queue.length && !closing) {
      const { name, target } = queue.shift();
      let locked = false;
      try {
        // A focus change without a disk change must leave an active IME alone.
        if (name === 'focus' && (!active.file || disk.matches(await disk.read(active.file), active.original))) continue;
        await editor('lock');
        locked = true;
        await run(name, target);
      } catch (error) {
        await editor('ask', '파일 작업을 완료하지 못했습니다', error.message, [['ok', '확인']]);
      } finally {
        if (locked && !closing) {
          await syncTabs();
          await editor('unlock');
        }
      }
    }
  } finally { busy = false; }
}

// Launch Services can deliver the document before Electron creates the window.
app.on('open-file', (event, target) => {
  event.preventDefault();
  win?.show();
  enqueue('open', target);
});

function fileMenu(label, name, accelerator) {
  return { label, accelerator, click: () => { if (!busy) enqueue(name); } };
}

app.whenReady().then(async () => {
  const dist = path.resolve(__dirname, '../dist');
  protocol.handle('diagram', request => {
    const url = new URL(request.url);
    const target = path.resolve(dist, '.' + decodeURIComponent(url.pathname));
    if (url.host !== 'editor' || !target.startsWith(dist + path.sep)) return new Response(null, { status: 403 });
    return net.fetch(pathToFileURL(target).href);
  });
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (_details, done) => done({ cancel: true }));
  session.defaultSession.setPermissionCheckHandler((contents, permission, requestingOrigin, details) =>
    allowClipboardWrite({ contents, trustedContents: win?.webContents, permission, requestingOrigin, details }));
  session.defaultSession.setPermissionRequestHandler((contents, permission, reply, details) =>
    reply(allowClipboardWrite({ contents, trustedContents: win?.webContents, permission, details })));
  win = new BrowserWindow({ width: 1200, height: 800, minWidth: 720, minHeight: 500, backgroundColor: '#ffffff',
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  // Excalidraw also handles Cmd+S and Cmd+O. Route document shortcuts before
  // Chromium dispatches them to the canvas or a focused text field.
  const shortcuts = { n: 'new', o: 'open', s: 'save', w: 'close-tab', q: 'close' };
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || !input.meta || input.control || input.alt || input.isComposing) return;
    const key = /^[a-z]$/i.test(input.key) ? input.key.toLowerCase() : input.code.replace(/^Key/, '').toLowerCase();
    const command = input.shift ? ({ s: 'copy', w: 'close' }[key]) : shortcuts[key];
    if (!command) return;
    event.preventDefault();
    if (!busy && !input.isAutoRepeat) enqueue(command);
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', event => event.preventDefault());
  win.on('focus', () => enqueue('focus'));
  win.on('close', event => {
    if (!closing && ready) { event.preventDefault(); enqueue('close'); }
  });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: 'appMenu' },
    { label: '파일', submenu: [
      fileMenu('새 도식', 'new', 'Cmd+N'), fileMenu('열기…', 'open', 'Cmd+O'),
      fileMenu('저장', 'save', 'Cmd+S'), fileMenu('다른 이름으로 저장…', 'copy', 'Cmd+Shift+S'),
      { type: 'separator' }, fileMenu('파일을 휴지통으로 이동…', 'trash'),
      { type: 'separator' }, fileMenu('탭 닫기', 'close-tab', 'Cmd+W'), fileMenu('창 닫기', 'close', 'Cmd+Shift+W'),
    ] },
    { role: 'editMenu' }, { role: 'windowMenu' },
  ]));
  await win.loadURL(origin + '/index.html');
});
app.on('window-all-closed', () => app.quit());
