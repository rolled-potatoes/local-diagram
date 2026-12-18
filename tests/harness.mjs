// Native end-to-end harness. Build the test app with `npm run build:automation` first.
// Keys, mouse drags and file panels use real macOS input; the automation channel only reads page state.
import { execFile as run, execFileSync, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';

export const exec = promisify(run);
export const dir = process.env.EVIDENCE_DIR;
assert(path.isAbsolute(dir) && dir.startsWith('/private/tmp/'), 'EVIDENCE_DIR must be an absolute path under /private/tmp/');
export const appPath = path.resolve('release/Local Diagram-darwin-arm64/Local Diagram.app');
export const log = async line => { console.log(line); await fs.appendFile(path.join(dir, 'checks.log'), line + '\n'); };
export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
export const read = async name => JSON.parse(await fs.readFile(name, 'utf8'));

const inputTool = path.join(dir, '.input');
execFileSync('swiftc', ['-O', '-o', inputTool, 'tests/native/input.swift']);
export const input = (...args) => exec(inputTool, args.map(String));

async function waitFor(check, timeout = 8000, label = 'condition') {
  const end = Date.now() + timeout;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error('Timed out waiting for ' + label);
    await sleep(60);
  }
}

export async function osa(...lines) {
  const { stdout } = await exec('osascript', lines.flatMap(line => ['-e', line]));
  return stdout.trim();
}
const inApp = (...lines) => osa('tell application "System Events" to tell process "Local Diagram"', ...lines, 'end tell');

export async function launch(...files) {
  const child = spawn(path.join(appPath, 'Contents/MacOS/Local Diagram'), [], { stdio: ['pipe', 'pipe', 'inherit'] });
  const pending = new Map();
  let buffer = '', next = 0;
  child.stdout.on('data', chunk => {
    buffer += chunk;
    let index;
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index);
      buffer = buffer.slice(index + 1);
      if (!line.startsWith('AUTOMATION ')) continue;
      const answer = JSON.parse(line.slice(11));
      pending.get(answer.id)?.(answer);
      pending.delete(answer.id);
    }
  });
  const exited = new Promise(resolve => child.on('exit', resolve));
  const request = body => new Promise((resolve, reject) => {
    const id = ++next;
    pending.set(id, answer => answer.error ? reject(new Error(answer.error)) : resolve(answer.value));
    child.stdin.write(JSON.stringify({ id, ...body }) + '\n');
  });
  const app = {
    child, exited,
    eval: js => request({ js }),
    window: () => request({ window: true }),
    text: selector => app.eval(`return document.querySelector(${JSON.stringify(selector)})?.textContent ?? null`),
    async front() { await inApp('set frontmost to true'); await sleep(250); },
    async key(key, ...modifiers) {
      await app.front();
      const using = modifiers.length ? ` using {${modifiers.map(m => m + ' down').join(', ')}}` : '';
      await inApp(`keystroke "${key}"${using}`);
      await sleep(250);
    },
    async keyCodes(codes) {
      await app.front();
      await inApp(`repeat with k in {${codes.join(',')}}`, 'key code k', 'delay 0.06', 'end repeat');
    },
    // Page (CSS) coordinates to a real drag on screen.
    async drag(x1, y1, x2, y2) {
      await app.front();
      const { x, y } = await app.window();
      await input('drag', x + x1, y + y1, x + x2, y + y2);
      await sleep(150);
    },
    async click(x1, y1) {
      await app.front();
      const { x, y } = await app.window();
      await input('click', x + x1, y + y1);
      await sleep(150);
    },
    state: value => waitFor(async () => await app.text('#state') === value, 8000, 'state ' + value),
    current: target => waitFor(async () => norm(await app.text('#location')) === norm(target), 8000, 'location ' + target),
    tabs: () => app.eval(`return [...document.querySelectorAll('[role=tab]')].map(tab => tab.textContent)`),
    unlocked: () => waitFor(() => app.eval(`return !document.querySelector('main').inert && !document.querySelector('dialog').open`), 8000, 'unlocked editor'),
    question: () => waitFor(() => app.eval(`return document.querySelector('dialog').open && document.querySelector('#question').textContent`), 8000, 'question dialog'),
    choose: label => app.eval(`[...document.querySelectorAll('dialog[open] button')].find(b => b.textContent === ${JSON.stringify(label)}).click()`),
    async shot(name) {
      const { number } = await app.window();
      await exec('screencapture', ['-x', '-o', '-l', String(number), path.join(dir, name + '.png')]);
    },
    async quit() {
      if (child.exitCode === null) child.kill('SIGKILL');
      await exited;
    },
  };
  await waitFor(() => app.eval('return document.title !== "Local Diagram" && !!document.querySelector(".excalidraw canvas")').catch(() => false), 15000, 'editor ready');
  for (const file of files) await exec('open', ['-a', appPath, file]);
  return app;
}
const norm = value => (value ?? '').normalize().replace(/^\/private\/tmp\//, '/tmp/');

// Accept a real NSSavePanel/NSOpenPanel sheet at the given folder and name.
const findInSheet = (role, name) => [
  'set found to missing value',
  'set all to entire contents of sheet 1 of window 1', 'repeat with e in all',
  'try', 'set r to (role of e) as text', 'set n to (name of e) as text', `if r = "${role}" and n = "${name}" then`, 'set found to e', 'exit repeat', 'end if', 'end try',
  'end repeat',
];
async function goTo(target) {
  await sheet();
  await sleep(500);
  await inApp('keystroke "g" using {command down, shift down}', 'delay 0.7',
    'set value of (first text field of sheet 1 of sheet 1 of window 1) to ' + JSON.stringify(target),
    'delay 0.3', 'keystroke return', 'delay 1');
}
export async function savePanel(folder, name) {
  await goTo(folder);
  await inApp(...findInSheet('AXTextField', '별도 저장:'), 'set value of found to ' + JSON.stringify(name), 'delay 0.3',
    ...findInSheet('AXButton', '저장'), 'click found');
}
export async function openPanel(file) {
  await goTo(file);
  await inApp(...findInSheet('AXButton', '열기'), 'click found');
}
export async function cancelPanel() {
  await sheet();
  await inApp(...findInSheet('AXButton', '취소'), 'click found');
}
export const sheet = () => waitFor(async () => await inApp('exists sheet 1 of window 1') === 'true', 8000, 'file panel');

// Screenshots for Playwright pages (official SDK check) and the native window.
export async function shot(target, name) {
  if (target.screenshot) return target.screenshot({ path: path.join(dir, name + '.png') });
  return target.shot(name);
}
