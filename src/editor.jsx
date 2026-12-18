import React from 'react';
import { createRoot } from 'react-dom/client';
import { Excalidraw, loadFromBlob, serializeAsJSON, MainMenu, hashElementsVersion } from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';
import './editor.css';

const canvas = document.querySelector('#canvas');
const root = createRoot(canvas);
const dialog = document.querySelector('dialog');
const tabStrip = document.querySelector('#tabs');
const sessions = new Map([[1, { scene: {} }]]);
let activeID = 1;
let filePath = null, activeTitle = '제목 없음';
let api, generation = 0, timer, focusTabs;
// A hidden or minimized window may pause animation frames; never wait on them indefinitely.
const frame = () => new Promise(resolve => { requestAnimationFrame(resolve); setTimeout(resolve, 100); });
const actions = { loadScene: false, saveToActiveFile: false, export: false, saveAsImage: false, clearCanvas: false };

function snapshot() {
  return serializeAsJSON(api.getSceneElements(), api.getAppState(), api.getFiles(), 'local');
}

function titleFor(path, untitled) {
  return path?.split('/').pop() || untitled;
}

function status() {
  const session = sessions.get(activeID);
  const dirty = session.baseline !== session.content;
  const title = activeTitle;
  document.querySelector('#name').textContent = title;
  document.querySelector('#state').textContent = dirty ? '미저장' : filePath ? '저장됨' : '새 문서';
  document.querySelector('#location').textContent = filePath || '';
  document.querySelector('#location').title = filePath || '';
  document.title = (dirty ? '● ' : '') + title + ' — Local Diagram';
  const tab = tabStrip.querySelector(`#document-tab-${activeID}`);
  if (tab) updateTab(tab, title, dirty);
}

function remember() {
  const session = sessions.get(activeID);
  const { scrollX, scrollY, zoom, viewBackgroundColor, gridSize, gridStep, gridModeEnabled } = api.getAppState();
  session.scene = {
    elements: api.getSceneElements(),
    files: api.getFiles(),
    appState: { scrollX, scrollY, zoom, viewBackgroundColor, gridSize, gridStep, gridModeEnabled },
  };
  session.content = snapshot();
}

async function mount(session) {
  const key = ++generation;
  let stamp, previousFiles;
  const keepBaseline = session.baseline !== session.content;
  await new Promise(resolve => {
    let initialized = false;
    const changed = (elements, state, files) => {
      if (key !== generation || !api || state.isLoading) return;
      const nextStamp = [hashElementsVersion(elements), state.viewBackgroundColor, state.gridSize, state.gridStep, state.gridModeEnabled].join('/');
      if (initialized && stamp === nextStamp && previousFiles === files) return;
      session.content = serializeAsJSON(elements, state, files, 'local');
      stamp = nextStamp;
      previousFiles = files;
      if (!initialized) {
        initialized = true;
        if (!keepBaseline) session.baseline = session.content;
        resolve();
      }
      status();
    };
    api = null;
    root.render(<Excalidraw key={key} initialData={session.scene} langCode="ko-KR"
      excalidrawAPI={value => { api = value; }} onChange={changed} UIOptions={{ canvasActions: actions }}
      validateEmbeddable={false} autoFocus>
      <MainMenu><MainMenu.Item onSelect={() => desktop.command('new')}>새 도식</MainMenu.Item>
        <MainMenu.Item onSelect={() => desktop.command('open')}>열기…</MainMenu.Item>
        <MainMenu.Item onSelect={() => desktop.command('save')}>저장</MainMenu.Item>
        <MainMenu.Item onSelect={() => desktop.command('copy')}>다른 이름으로 저장…</MainMenu.Item>
        <MainMenu.Item onSelect={() => desktop.command('trash')}>파일을 휴지통으로 이동…</MainMenu.Item>
      </MainMenu>
    </Excalidraw>);
  });
  // An active session already has its scene in the editor.
  session.scene = null;
}

function button(label, action) {
  const item = document.createElement('button');
  item.type = 'button';
  item.textContent = label;
  item.onclick = action;
  return item;
}

function updateTab(tab, title, dirty) {
  tab.classList.toggle('dirty', dirty);
  tab.setAttribute('aria-label', dirty ? title + ' (미저장)' : title);
}

function showTabs(documents, selected) {
  const items = documents.map(({ id, file, title: untitled }) => {
    const title = titleFor(file, untitled);
    const item = document.createElement('div');
    item.className = 'document-tab';
    item.setAttribute('role', 'presentation');
    item.title = file || title;

    const current = id === selected;
    const tab = button(title, () => desktop.command('select-tab', id));
    tab.id = `document-tab-${id}`;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', 'canvas');
    tab.setAttribute('aria-selected', current);
    tab.tabIndex = current ? 0 : -1;
    const session = sessions.get(id);
    updateTab(tab, title, session.baseline !== session.content);
    const close = button('×', () => desktop.command('close-tab', id));
    close.className = 'close-tab';
    close.setAttribute('aria-label', title + ' 닫기');
    close.tabIndex = -1;
    item.append(tab, close);
    return item;
  });
  tabStrip.replaceChildren(...items);
  const current = tabStrip.querySelector('[aria-selected="true"]');
  canvas.setAttribute('aria-labelledby', current.id);
  current.parentElement.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  const selectedDocument = documents.find(doc => doc.id === selected);
  filePath = selectedDocument.file;
  activeTitle = titleFor(filePath, selectedDocument.title);
  status();
}

tabStrip.addEventListener('keydown', event => {
  const tabs = [...tabStrip.querySelectorAll('[role="tab"]')];
  const index = tabs.indexOf(event.target);
  if (index === -1) return;
  const next = {
    ArrowLeft: (index + tabs.length - 1) % tabs.length,
    ArrowRight: (index + 1) % tabs.length,
    Home: 0,
    End: tabs.length - 1,
  }[event.key];
  if (Number.isInteger(next)) {
    event.preventDefault();
    tabs[next].click();
  } else if (event.key === 'Delete') {
    event.preventDefault();
    event.target.nextElementSibling.click();
  }
});

function ask(title, detail, choices) {
  document.querySelector('#question').textContent = title;
  document.querySelector('#detail').textContent = detail;
  const buttons = choices.map(([value, label]) => {
    const button = document.createElement('button');
    button.textContent = label;
    button.onclick = () => dialog.close(value);
    return button;
  });
  document.querySelector('#answers').replaceChildren(...buttons);
  dialog.returnValue = 'cancel';
  return new Promise(resolve => {
    dialog.onclose = () => resolve(dialog.returnValue);
    dialog.showModal();
    buttons[0].focus();
  });
}

const methods = {
  async lock() {
    if (canvas.contains(document.activeElement) && document.activeElement.matches('textarea,input,[contenteditable=true]')) {
      document.activeElement.blur();
      await frame();
    }
    focusTabs = tabStrip.contains(document.activeElement);
    tabStrip.inert = true;
    canvas.inert = true;
  },
  unlock() {
    canvas.inert = false;
    tabStrip.inert = false;
    const target = focusTabs ? tabStrip.querySelector('[aria-selected="true"]') : canvas.querySelector('.excalidraw');
    target?.focus({ preventScroll: true });
  },
  dirty(id) { return methods.snapshot(id) !== sessions.get(id).baseline; },
  snapshot(id) { return id === activeID ? snapshot() : sessions.get(id).content; },
  async select(id) {
    remember();
    activeID = id;
    await mount(sessions.get(id));
  },
  remove(id) { sessions.delete(id); },
  tabs: showTabs,
  async replace(id, data) {
    let scene = {};
    if (data !== null) {
      const raw = JSON.parse(data);
      if (raw?.type !== 'excalidraw' || !Array.isArray(raw.elements)) throw new Error('Excalidraw 장면 형식을 확인하세요.');
      scene = await loadFromBlob(new Blob([data], { type: 'application/json' }), null, null);
      const present = new Set(scene.elements.map(element => element.id));
      if (raw.elements.some(element => !element.isDeleted && element.id && !present.has(element.id))) throw new Error('일부 도형을 읽을 수 없습니다.');
      scene.scrollToContent = true;
    }
    const session = { scene };
    sessions.set(id, session);
    if (id === activeID) await mount(session);
  },
  saved(id, content) {
    const session = sessions.get(id);
    session.baseline = content;
    session.content = content;
  },
  ask,
  notice(message) {
    clearTimeout(timer);
    document.querySelector('#notice').textContent = message;
    timer = setTimeout(() => { document.querySelector('#notice').textContent = ''; }, 5000);
  },
};
desktop.onRequest((name, ...args) => methods[name](...args));
document.querySelector('nav').onclick = event => {
  if (event.target.dataset.command) desktop.command(event.target.dataset.command);
};
// Keep composition keystrokes in the native text input, away from canvas shortcuts.
window.addEventListener('keydown', event => {
  if (event.isComposing || event.keyCode === 229) event.stopImmediatePropagation();
}, true);
window.addEventListener('drop', event => {
  if ([...event.dataTransfer.files].some(file => /\.(excalidraw|json)$/i.test(file.name))) {
    event.preventDefault();
    event.stopImmediatePropagation();
    methods.notice('도식 파일은 파일 메뉴의 열기(⌘O)로 여세요.');
  }
}, true);

mount(sessions.get(activeID)).then(() => {
  showTabs([{ id: activeID, file: null, title: activeTitle }], activeID);
  desktop.ready();
});
