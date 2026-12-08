import { _electron as electron } from 'playwright-core';
import { execFile as run } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';

export const exec = promisify(run);
export const dir = process.env.EVIDENCE_DIR;
assert(path.isAbsolute(dir) && dir.startsWith('/private/tmp/'));
export const appPath = path.resolve('release/Local Diagram-darwin-arm64/Local Diagram.app');
export const log = async line => { console.log(line); await fs.appendFile(path.join(dir, 'checks.log'), line + '\n'); };
export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let active;
export async function launch() {
  const app = await electron.launch({ executablePath: path.join(appPath, 'Contents/MacOS/Local Diagram'),
    args: ['--user-data-dir=' + path.join(dir, 'profile')], timeout: 20000 });
  active = app;
  const page = await app.firstWindow();
  page.setDefaultTimeout(6500);
  page.on('pageerror', e => console.error('renderer:', e.message));
  await page.locator('.excalidraw canvas').first().waitFor();
  await page.waitForTimeout(350);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].focus());
  return { app, page };
}
export const key = async k => {
  await active.evaluate(({BrowserWindow}, keyCode) => {
    const win = BrowserWindow.getAllWindows()[0];
    win.focus();
    const mods = ['meta'];
    win.webContents.sendInputEvent({type:'keyDown',keyCode,modifiers:mods});
    win.webContents.sendInputEvent({type:'keyUp',keyCode,modifiers:mods});
  }, k.toUpperCase());
};
// Select a fixture as the initial location, then accept the real macOS panel.
export async function preset(app, kind, target) {
  await app.evaluate(({dialog}, {kind,target}) => {
    const original = dialog[kind];
    dialog[kind] = (win, options) => {
      dialog[kind] = original;
      return original.call(dialog, win, {...options, defaultPath:target});
    };
  }, {kind,target});
}
export async function panel(selectFile) {
  const lines = [
    'tell application "System Events" to tell process "Local Diagram"',
    'repeat 80 times', 'if exists sheet 1 of window 1 then exit repeat', 'delay 0.1', 'end repeat',
    'delay 0.6', 'set allItems to entire contents of sheet 1 of window 1',
    ...(selectFile ? ['repeat with rowItem in rows of outline 1 of scroll area 1 of splitter group 1 of splitter group 1 of sheet 1 of window 1',
      'set filename to value of text field 1 of UI element 1 of rowItem',
      'if filename is "' + path.basename(selectFile) + '" or filename is "' + path.basename(selectFile,'.excalidraw') + '" then',
      'set selected of rowItem to true', 'exit repeat', 'end if', 'end repeat'] : []),
    'repeat with elem in allItems',
    'if role of elem is "AXButton" and (name of elem is in {"저장", "열기", "Save", "Open"}) then',
    'perform action "AXPress" of elem', 'return', 'end if', 'end repeat',
    'error "file panel buttons unavailable"', 'end tell',
  ];
  await exec('osascript', lines.flatMap(line => ['-e', line]));
}
export async function draw(page, tool, x, y, x2, y2) {
  await page.keyboard.press(tool);
  await page.mouse.move(x,y);
  await page.mouse.down();
  await page.mouse.move(x2,y2,{steps:9});
  await page.mouse.up();
  await page.waitForTimeout(90);
}
export async function label(page, x, y, text) {
  await page.keyboard.press('t');
  await page.mouse.click(x,y);
  const field = page.locator('textarea.excalidraw-wysiwyg');
  await field.waitFor();
  await page.keyboard.insertText(text);
  await page.keyboard.press('Escape');
}
export const state = (page, value) => page.waitForFunction(value => document.querySelector('#state').textContent === value, value);
export const current = (page, target) => page.waitForFunction(target => document.querySelector('#location').textContent.normalize().replace(/^\/private\/tmp\//, '/tmp/') === target.normalize().replace(/^\/private\/tmp\//, '/tmp/'), target);
export const shot = (page, name) => page.screenshot({path:path.join(dir, name + '.png')});
export const read = async name => JSON.parse(await fs.readFile(name, 'utf8'));
export const choice = (page, name) => page.locator('dialog[open]').getByRole('button', {name,exact:true}).click();
