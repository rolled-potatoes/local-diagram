import {launch,dir,exec,draw,choice,state,current,log,read,shot,appPath,sleep} from './harness.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
for (const action of ['close','quit']) {
  const folder=path.join(dir,'종료 검증 '+action);
  await fs.mkdir(folder,{recursive:true});
  const file=path.join(folder,'저장 시험.excalidraw');
  await fs.copyFile(path.join(dir,'01-원본.excalidraw'),file);
  const before=await fs.readFile(file);
  const {app,page}=await launch();
  try {
    await exec('open',['-a',appPath,file]); await current(page,file);
    await page.waitForFunction(()=>!document.querySelector('main').inert);
    if(action==='close') {
      await app.evaluate(({app,BrowserWindow})=>{app.focus({steal:true}); BrowserWindow.getAllWindows()[0].focus();});
      await sleep(300);
      await page.keyboard.press('t'); await page.mouse.click(515,525);
      const input=page.locator('textarea.excalidraw-wysiwyg'); await input.waitFor();
      await app.evaluate(({app,BrowserWindow})=>{app.focus({steal:true}); BrowserWindow.getAllWindows()[0].focus();});
      await input.evaluate(el=>{
        window.inputTrace=[];
        for (const name of ['compositionstart','compositionend','compositionupdate','beforeinput','input','keydown','blur','focus']) el.addEventListener(name,event=>{
          window.inputTrace.push([name,event.data,event.key,el.value,el.selectionStart,el.selectionEnd]);
        });
      });
      await exec('osascript',['-e','tell application "System Events" to tell process "Local Diagram"',
        '-e','set frontmost to true','-e','delay 0.3','-e','repeat with k in {5,40,1,15,46,3}',
        '-e','key code k','-e','delay 0.06','-e','end repeat','-e','end tell']);
      await sleep(200);
      const composed=await input.inputValue();
      assert.equal(composed,'한글');
      await log('3 macOS physical-key-code sequence in text field produced '+JSON.stringify(composed));
      await fs.writeFile(path.join(dir,'03-ime.json'),JSON.stringify(await page.evaluate(()=>window.inputTrace),null,2));
      await shot(page,'03-native-input');
      await page.keyboard.press('Escape');
    }
    await draw(page,'r',390,610,475,655); await state(page,'미저장');
    const close = () => app.evaluate(({ app, BrowserWindow }, action) => {
      if (action === 'close') BrowserWindow.getAllWindows()[0].close();
      else app.quit();
    }, action);
    await fs.chmod(folder,0o555);
    await close(); await choice(page,'저장');
    await page.locator('dialog[open]').getByText('파일 작업을 완료하지 못했습니다').waitFor();
    await shot(page,'06-'+action+'-save-error'); await choice(page,'확인');
    await state(page,'미저장'); assert.deepEqual(await fs.readFile(file),before);
    await fs.chmod(folder,0o755);
    await page.waitForFunction(()=>!document.querySelector('main').inert);
    await sleep(150);
    await close();
    const stopped=app.waitForEvent('close',{timeout:8000});
    await choice(page,'저장').catch(e=>{if(!String(e).includes('closed'))throw e;});
    await stopped;
    assert((await read(file)).elements.length > JSON.parse(before).elements.length);
    await log('6 PASS '+action+' stays open on EACCES; after permission restored, save persists before process exit.');
  } catch(e) {
    await app.evaluate(({app})=>app.exit(1)).catch(()=>{}); throw e;
  } finally { await fs.chmod(folder,0o755); }
}
