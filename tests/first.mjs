import { launch, dir, log, key, panel, preset, draw, label, state, current, shot, read } from './harness.mjs';
import path from 'node:path';
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
const { app, page } = await launch();
try {
  const requests = [];
  const responses = [];
  page.on('response', res => responses.push({url:res.url(),status:res.status()}));
  page.on('request', req => requests.push(req.url()));
  await page.context().setOffline(true);
  await page.reload();
  await page.locator('.excalidraw canvas').first().waitFor();
  await key('n');
  await page.waitForTimeout(250);
  await draw(page, 'r', 360,235,520,345);
  await state(page,'미저장');
  await draw(page, 'r', 690,235,850,345);
  await draw(page, 'a', 522,286,687,286);
  await label(page, 395,282,'기획 검토');
  await page.locator('canvas').last().evaluate(canvas => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(['<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48"><circle cx="24" cy="24" r="22" fill="#856bac"/></svg>'], '표시.svg', {type:'image/svg+xml'}));
    canvas.dispatchEvent(new DragEvent('drop', {dataTransfer, clientX:600, clientY:450, bubbles:true, cancelable:true}));
  });
  await page.waitForTimeout(450);
  await page.keyboard.press('Escape');
  const target = path.join(dir, '기획 도식.excalidraw');
  await preset(app,'showSaveDialog',target);
  await key('s');
  await panel();
  await current(page,target);
  await state(page,'저장됨');
  const doc = await read(target);
  assert.equal(doc.type,'excalidraw');
  assert.equal(doc.elements.filter(e=>e.type==='rectangle').length,2);
  const arrow = doc.elements.find(e=>e.type==='arrow');
  assert(arrow.startBinding && arrow.endBinding);
  assert(doc.elements.some(e=>e.text==='기획 검토'));
  assert(doc.files[doc.elements.find(e=>e.type==='image').fileId]);
  await fs.copyFile(target,path.join(dir,'01-원본.excalidraw'));
  await fs.writeFile(path.join(dir,'01-requests.json'),JSON.stringify(requests,null,2));
  assert(responses.some(r=>r.url.startsWith('diagram://editor/fonts/') && r.status===200));
  assert(!responses.some(r=>/^https?:/.test(r.url) && r.status<400));
  await fs.writeFile(path.join(dir,'01-responses.json'),JSON.stringify(responses,null,2));
  await shot(page,'01-offline');
  await log('1 PASS packaged offline renderer reload, Cmd+N, R/A/T, embedded SVG, Cmd+S native panel. ' + target);
} catch(e) { console.error(e); await shot(page,'failure-first'); await app.evaluate(({app})=>app.exit(1)).catch(()=>{}); throw e; }
finally { await app.close(); }
