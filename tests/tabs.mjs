import { launch, dir, appPath, key, exec, draw, choice, state, current, read, shot, log } from './harness.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';

const file = name => path.join(dir, name + '.excalidraw');
const alpha = file('첫 도식'), beta = file('둘째 도식'), alias = file('같은 도식'), broken = file('깨진 도식');
const fixture = JSON.stringify({ type: 'excalidraw', version: 2, elements: [], appState: {}, files: {} });
await Promise.all([fs.writeFile(alpha, fixture), fs.writeFile(beta, fixture), fs.writeFile(broken, '{broken')]);
await fs.link(alpha, alias);

const { app, page } = await launch();
const tabs = page.getByRole('tab');
const active = () => page.getByRole('tab', { selected: true });
const idle = () => page.waitForFunction(() => !document.querySelector('main').inert && !document.querySelector('dialog').open);
const title = name => page.locator('dialog[open]').getByRole('heading', { name }).waitFor();
const open = async target => {
  await exec('open', ['-a', appPath, target]);
  await current(page, target);
  await idle();
};
const tabFor = async target => {
  const titles = await tabs.allTextContents();
  const index = titles.findIndex(title => title.normalize() === path.basename(target).normalize());
  assert.notEqual(index, -1, 'Expected an open tab for ' + target);
  return tabs.nth(index);
};
const select = async target => {
  await (await tabFor(target)).click();
  await current(page, target);
  await idle();
};
const edit = async tool => {
  await page.locator('main .excalidraw').focus();
  await draw(page, tool, 355, 380, 470, 455);
  await state(page, '미저장');
};
const dialogResult = (method, result) => app.evaluate(({ dialog }, { method, result }) => {
  const original = dialog[method];
  dialog[method] = async (_window, options) => {
    dialog[method] = original;
    if (method === 'showOpenDialog' && !options.properties.includes('multiSelections')) throw new Error('Multiple selection is missing');
    return result;
  };
}, { method, result });
const close = async target => (await tabFor(target)).locator('..').locator('.close-tab').click();

try {
  await dialogResult('showOpenDialog', { canceled: false, filePaths: [alpha, broken, beta] });
  await key('o');
  await title('파일 작업을 완료하지 못했습니다');
  assert.equal(await page.locator('#tabs [role=tab]').count(), 1);
  await choice(page, '확인');
  await current(page, beta);
  await idle();
  assert.equal(await tabs.count(), 2);
  await select(alpha);
  await edit('r');
  await select(beta);
  await state(page, '저장됨');
  await edit('4');
  await shot(page, 'tabs-two-dirty');

  // Cancel closing an inactive dirty tab, then save it while the other tab stays selected.
  await close(alpha);
  await title('변경 사항을 저장할까요?');
  await choice(page, '취소');
  await idle();
  assert.equal(await tabs.count(), 2);
  await dialogResult('showSaveDialog', { canceled: false, filePath: alpha });
  await app.evaluate(({ Menu, BrowserWindow }) => {
    const items = Menu.getApplicationMenu().items.find(item => item.label === '파일').submenu.items;
    items.find(item => item.label === '다른 이름으로 저장…').click(undefined, BrowserWindow.getAllWindows()[0]);
  });
  await title('파일 작업을 완료하지 못했습니다');
  assert.match(await page.locator('#detail').innerText(), /다른 탭에서 열려 있는 파일/);
  await choice(page, '확인');
  await idle();
  assert.equal(await fs.readFile(alpha, 'utf8'), fixture);
  await exec('open', ['-a', appPath, alias]);
  await current(page, alpha);
  await state(page, '미저장');
  await idle();
  assert.equal(await tabs.count(), 2);
  await select(beta);
  await close(alpha);
  await choice(page, '저장');
  await idle();
  await current(page, beta);
  assert.equal(await tabs.count(), 1);
  assert.deepEqual((await read(alpha)).elements.map(element => element.type), ['rectangle']);
  assert.equal(await fs.readFile(beta, 'utf8'), fixture);

  await key('s');
  await state(page, '저장됨');
  await idle();
  assert.deepEqual((await read(beta)).elements.map(element => element.type), ['ellipse']);
  await key('w');
  await state(page, '새 문서');
  await idle();
  assert.equal(await tabs.count(), 1);
  await open(alpha);
  await open(beta);
  assert.equal(await tabs.count(), 2);
  await select(alpha);
  await active().press('ArrowRight');
  await current(page, beta);
  await idle();

  // An external update in an inactive file is read when that tab is selected.
  const updated = await read(alpha);
  updated.appState.viewBackgroundColor = '#eeeeee';
  await fs.writeFile(alpha, JSON.stringify(updated));
  await close(beta);
  await current(page, alpha);
  await page.getByText('디스크의 최신 도식을 열었습니다.').waitFor();
  await state(page, '저장됨');
  await idle();
  await open(beta);
  await select(alpha);

  await edit('r');
  await select(beta);
  await edit('4');
  await app.evaluate(({ app }) => app.quit());
  await title('변경 사항을 저장할까요?');
  assert.match((await page.locator('#detail').innerText()).normalize(), /둘째 도식/);
  await choice(page, '폐기');
  await page.waitForFunction(() => {
    const detail = document.querySelector('dialog[open] #detail');
    return detail?.textContent.normalize().includes('첫 도식');
  });
  await choice(page, '취소');
  await idle();
  assert.equal(await page.getByRole('tab', { name: /미저장/ }).count(), 2);
  for (let index = 0; index < 8; index++) {
    await key('n');
    await page.locator('#tabs [role=tab]').nth(2 + index).waitFor();
    await idle();
  }
  assert.equal(new Set(await tabs.allTextContents()).size, 10);
  for (const width of [1200, 720]) {
    await app.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0].setSize(width, 700), width);
    await page.waitForFunction(width => window.innerWidth === width, width);
    await active().press('Home');
    await current(page, alpha);
    await idle();
    await active().press('End');
    await state(page, '새 문서');
    await idle();
    assert(await active().evaluate(tab => tab.parentElement.getBoundingClientRect().right <= document.querySelector('#tabs').getBoundingClientRect().right));
    await shot(page, 'tabs-' + width);
  }
  await active().press('Delete');
  await page.waitForFunction(() => document.querySelectorAll('#tabs [role=tab]').length === 9);
  await idle();
  await log('PASS multi-open with invalid file, independent drafts and saves, inactive close, duplicate file, destination collision, last-tab close, keyboard switch, external reload, quit cancellation.');
} catch (error) {
  await shot(page, 'failure-tabs').catch(() => {});
  throw error;
} finally {
  await app.evaluate(({ app }) => app.exit()).catch(() => {});
  await app.close().catch(() => {});
}
