import { _electron as electron } from 'playwright-core';
import { createServer } from 'node:net';
import { once } from 'node:events';
import path from 'node:path';
import assert from 'node:assert/strict';
import {dir,appPath,preset,panel,draw,label,state,current,shot,read,log} from './harness.mjs';

const server=createServer();
server.listen(0,'127.0.0.1');
await once(server,'listening');
const proxy='127.0.0.1:'+server.address().port;
await new Promise(resolve=>server.close(resolve));
const bundle=process.argv[2]||appPath;
const app=await electron.launch({executablePath:path.join(bundle,'Contents/MacOS/Local Diagram'),
  args:['--user-data-dir='+path.join(dir,'proxy-offline-profile'),'--proxy-server=http://'+proxy,'--proxy-bypass-list=<-loopback>']});
try {
  const page=await app.firstWindow();
  await page.locator('.excalidraw canvas').first().waitFor();
  const result=await app.evaluate(async({session})=>{
    const probe=session.fromPartition('network-check');
    const endpoint='http://offline-check.invalid/';
    const route=await probe.resolveProxy(endpoint);
    try { await probe.fetch(endpoint); return {route,error:null}; }
    catch(e) { return {route,error:e.message}; }
  });
  assert(result.route.includes(proxy));
  assert.match(result.error,/PROXY_CONNECTION_FAILED/);
  await draw(page,'r',350,250,525,340);
  await label(page,395,285,'오프라인 기획'); await state(page,'미저장');
  const target=path.join(dir,'오프라인 첫 실행.excalidraw');
  await preset(app,'showSaveDialog',target);
  await page.getByRole('button',{name:'저장',exact:true}).click(); await panel(); await current(page,target);
  assert((await read(target)).elements.some(e=>e.text==='오프라인 기획'));
  await shot(page,'01-cold-offline');
  await log('1 PASS fresh-profile cold start with Chromium network routed to closed loopback proxy ('+result.error+'); drew shape and Korean label and saved via native panel.');
} finally { await app.evaluate(({app})=>app.exit()).catch(()=>{}); }
