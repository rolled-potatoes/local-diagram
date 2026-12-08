import React from 'react';
import { createRoot } from 'react-dom/client';
import { Excalidraw, loadFromBlob, serializeAsJSON, MainMenu, hashElementsVersion } from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';
import './editor.css';

const canvas = document.querySelector('#canvas');
const root = createRoot(canvas);
const dialog = document.querySelector('dialog');
let api, baseline, filePath, generation = 0, lastStamp, lastFiles, serialized;
let timer;
let displayedPath, displayedDirty;
const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
const actions = { loadScene: false, saveToActiveFile: false, export: false, saveAsImage: false, clearCanvas: false };

function snapshot() {
  return serializeAsJSON(api.getSceneElements(), api.getAppState(), api.getFiles(), 'local');
}
function status() {
  const dirty = baseline !== serialized;
  if (filePath === displayedPath && dirty === displayedDirty) return;
  displayedPath = filePath;
  displayedDirty = dirty;
  const title = filePath?.split('/').pop() || '제목 없음';
  document.querySelector('#name').textContent = title;
  document.querySelector('#state').textContent = dirty ? '미저장' : filePath ? '저장됨' : '새 문서';
  document.querySelector('#location').textContent = filePath || '';
  document.querySelector('#location').title = filePath || '';
  document.title = (dirty ? '● ' : '') + title + ' — Local Diagram';
}
async function mount(initialData, path) {
  const key = ++generation;
  await new Promise(resolve => {
    let initialized = false;
    const changed = (elements, state, files) => {
      if (key !== generation || !api || state.isLoading) return;
      const stamp = [hashElementsVersion(elements), state.viewBackgroundColor, state.gridSize, state.gridStep, state.gridModeEnabled].join('/');
      if (!initialized || lastStamp !== stamp || lastFiles !== files) {
        serialized = serializeAsJSON(elements, state, files, 'local');
        lastStamp = stamp;
        lastFiles = files;
      }
      if (!initialized) {
        initialized = true;
        filePath = path;
        baseline = serialized;
        resolve();
      }
      status();
    };
    api = null;
    root.render(<Excalidraw key={key} initialData={initialData} langCode="ko-KR"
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
}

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
    canvas.inert = true;
  },
  unlock() { canvas.inert = false; document.querySelector('.excalidraw')?.focus({ preventScroll: true }); },
  dirty() { return snapshot() !== baseline; },
  snapshot,
  async replace(data, path) {
    let scene = {};
    if (data !== null) {
      const raw = JSON.parse(data);
      if (raw?.type !== 'excalidraw' || !Array.isArray(raw.elements)) throw new Error('Excalidraw 장면 형식을 확인하세요.');
      scene = await loadFromBlob(new Blob([data], { type: 'application/json' }), null, null);
      const present = new Set(scene.elements.map(element => element.id));
      if (raw.elements.some(element => !element.isDeleted && element.id && !present.has(element.id))) throw new Error('일부 도형을 읽을 수 없습니다.');
      scene.scrollToContent = true;
    }
    await mount(scene, path);
  },
  saved(path, content) { filePath = path; serialized = snapshot(); baseline = content; status(); },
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

mount({}, null).then(() => desktop.ready());
