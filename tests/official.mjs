import { build } from 'vite';
import { chromium } from 'playwright-core';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {dir,log,shot} from './harness.mjs';

const outDir=path.join(dir,'sdk-reader');
await build({root:'tests/official',base:'./',logLevel:'error',build:{outDir,emptyOutDir:false}});
const browser=await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
try {
  for (const [name,prefix] of [['03-편집 결과.excalidraw','03'],['04-교환 결과.excalidraw','04']]) {
    const page=await browser.newPage({viewport:{width:1120,height:720}});
    await page.route('**/*', async route=>{
      const url=new URL(route.request().url());
      if(url.host!=='sdk.test') return route.abort();
      const root=url.pathname.startsWith('/fonts/')?'node_modules/@excalidraw/excalidraw/dist/prod':outDir;
      await route.fulfill({path:path.join(root,decodeURIComponent(url.pathname))});
    });
    await page.addInitScript(()=>{window.EXCALIDRAW_ASSET_PATH='http://sdk.test/';});
    await page.goto('http://sdk.test/index.html');
    const input=await fs.readFile(path.join(dir,name),'utf8');
    const decoded=await page.evaluate(json=>window.inspectDocument(json), input);
    const before=JSON.parse(input);
    const fields=({id,type,x,y,width,height,startBinding,endBinding,fileId,text})=>({id,type,x,y,width,height,startBinding,endBinding,fileId,text});
    assert.deepEqual(decoded.elements.map(fields),before.elements.map(fields));
    for(const [id,file] of Object.entries(before.files)) assert.equal(decoded.files[id].dataURL,file.dataURL);
    await page.evaluate(()=>document.fonts.ready);
    await shot(page,prefix+'-official-sdk');
    await page.close();
    await log(prefix+' PASS independent official Excalidraw component in Chrome loaded '+name+'; IDs, bounds, labels, both bindings and image data match.');
  }
} finally { await browser.close(); }
