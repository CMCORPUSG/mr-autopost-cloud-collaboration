import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createSimulationHttpServer } from '../src/integration/simulation-http.js';

const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function waitFor(fn,limit=10000){
  const until=Date.now()+limit;
  while(Date.now()<until){try{const result=await fn();if(result)return result;}catch{}await sleep(100);}
  throw Error('Timed out waiting for browser condition');
}
const profile=await mkdtemp(join(tmpdir(),'autopost-chrome-'));
const fixture=new Map();
const stamp=new Date().toISOString();
const vault={get:k=>structuredClone(fixture.get(k)??null),set:(k,val)=>fixture.set(k,structuredClone(val)),remove:k=>fixture.delete(k)};
const srv=createSimulationHttpServer({demoOnly:true,localAccountCheck:true,credentialVault:vault,accountFetch:async(url)=>{const u=new URL(url);const data=u.hostname==='api.openai.com'?{data:[{id:'fixture-model'}]}:u.pathname.endsWith('/channels')?{items:[{id:'fixture-youtube',snippet:{title:'Fixture'},contentDetails:{relatedPlaylists:{uploads:'fixture-uploads'}}}]}:u.pathname.endsWith('/playlistItems')?{items:[]}:u.pathname.endsWith('/me/accounts')?{data:[{id:'fixture-facebook',name:'Fixture',instagram_business_account:{id:'fixture-instagram',username:'Fixture'}}]}:null;if(!data)throw Error('Unexpected fixture request');return {ok:true,json:async()=>data};}});
let browser,ws;
try{
  srv.listen(0,'127.0.0.1'); await once(srv,'listening');
  const origin='http://127.0.0.1:'+srv.address().port;
  browser=spawn(process.env.CHROME_BIN||'google-chrome',['--headless','--no-sandbox','--disable-dev-shm-usage','--disable-gpu','--no-first-run','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:'ignore'});
  const port=await waitFor(async()=>Number((await readFile(join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0]),30000);
  const tab=await waitFor(async()=> (await (await fetch('http://127.0.0.1:'+port+'/json/list')).json()).find(t=>t.type==='page'));
  ws=new WebSocket(tab.webSocketDebuggerUrl);await once(ws,'open');
  const pending=new Map(),exceptions=[],violations=[];
  let id=0;
  ws.addEventListener('message', e=>{
    const msg=JSON.parse(e.data);
    if(msg.id){const f=pending.get(msg.id);if(f){pending.delete(msg.id);msg.error?f.reject(Error(msg.error.message)):f.resolve(msg.result);}}
    if(msg.method==='Runtime.exceptionThrown')exceptions.push(msg.params.exceptionDetails.text);
    if(msg.method==='Log.entryAdded' && msg.params.entry.source==='security')violations.push(msg.params.entry.text);
  });
  const cdp=(method,params={})=>new Promise((resolve,reject)=>{const i=++id;pending.set(i,{resolve,reject});ws.send(JSON.stringify({id:i,method,params}));setTimeout(()=>{if(pending.delete(i))reject(Error('CDP timeout '+method));},10000).unref();});
  const ev=async expression=>{const r=await cdp('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.text);return r.result.value;};
  await cdp('Runtime.enable');await cdp('Log.enable');await cdp('Page.enable');
  await cdp('Page.navigate',{url:origin});
  await waitFor(()=>ev("document.querySelectorAll('#nav a').length === 14 && document.querySelector('main').textContent.includes('Sin marca activa')"));
  await ev("document.querySelector('[data-theme-choice=dark]').click()");
  assert.equal(await ev("document.documentElement.dataset.theme"),'dark');
  const routes=await ev("Array.from(document.querySelectorAll('#nav a'),a=>a.hash)");
  await mkdir('visual-check',{recursive:true});
  for(const width of [375,768,1280,1920]){
    await cdp('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false});
    for(const route of routes){
      await ev('location.hash='+JSON.stringify(route));
      await waitFor(()=>ev("document.querySelector('#nav a[aria-current=page]')?.hash === "+JSON.stringify(route)));
      const overflow=await ev("document.documentElement.scrollWidth > innerWidth + 2");
      assert.equal(overflow,false,width+' '+route+' horizontal overflow');
      if(route==='#redes'){
        assert.deepEqual(await ev("Array.from(document.querySelectorAll('.conn-social-stack > [data-conn-card]'),el=>el.dataset.connCard)"),['facebook','instagram','youtube','tiktok']);
        assert.equal(await ev("getComputedStyle(document.querySelector('.conn-social-stack')).gridTemplateColumns.trim().split(' ').filter(Boolean).length"),1);
        assert.equal(await ev("!document.querySelector('main').textContent.includes('Registro de capacidades del backend')"),true);
      }
      if(width===1280){
        await sleep(350);
        const shot=await cdp('Page.captureScreenshot',{format:'png'});
        await writeFile('visual-check/'+route.slice(1)+'-1280-night.png',Buffer.from(shot.data,'base64'));
      }
    }
    await ev("location.hash='#dashboard'");
    await waitFor(()=>ev("document.querySelector('main').textContent.includes('Sin marca activa')"));
    await sleep(350);
    const shot=await cdp('Page.captureScreenshot',{format:'png'});
    await writeFile('visual-check/dashboard-'+width+'.png',Buffer.from(shot.data,'base64'));
    console.log('Responsive: '+width+' px, all 14 routes');
  }
  await ev("location.hash='#ia'");
  await waitFor(()=>ev("!!document.querySelector('[data-action=editorial-pilot]')"));
  await ev("document.querySelector('[data-action=editorial-pilot]').click()");
  await waitFor(()=>ev("document.querySelector('#pilotTokens')?.textContent === '0'"));
  assert.equal(await ev("document.querySelector('#pilotTokens').textContent"),"0");
  assert.equal(await ev("document.querySelectorAll('.pilot-proposal').length"),6);
  await ev("location.hash='#configuracion'");
  await waitFor(()=>ev("!!document.querySelector('#prefCalendar')"));
  await ev("document.querySelector('#prefCalendar').value='week';document.querySelector('#prefDemo').checked=false;document.querySelector('[data-action=save-preferences]').click()");
  assert.deepEqual(await ev("JSON.parse(localStorage.getItem('mr-autopost-local-preferences-v1'))"),{calendarView:'week',showDemo:false});
  await ev("location.hash='#calendario'");
  await waitFor(()=>ev("document.querySelector('main').textContent.includes('Requisitos obligatorios')"));
  assert.equal(await ev("!!document.querySelector('[data-action=gate-check]')"),true);
  for(const provider of ['facebook','instagram','youtube'])fixture.set('social:demo:'+provider,{platform:provider,token:'visual-fixture-token',accounts:[{id:'fixture-'+provider,name:'Fixture'}],verifiedAt:stamp});
  fixture.set('ai',{gpt:{key:'visual-fixture-key',models:['fixture-model'],testedModel:'fixture-model',verifiedAt:stamp}});
  await ev("location.hash='#canales'");
  await waitFor(()=>ev("document.querySelector('main').textContent.includes('Fixture')"));
  await ev("location.hash='#calendario'");
  await waitFor(()=>ev("!!document.querySelector('[data-action=gate-check]') || !!document.querySelector('.cal--week')"));
  await ev("document.querySelector('[data-action=gate-check]')?.click()");
  await waitFor(()=>ev("!!document.querySelector('.cal--week')"));
  assert.equal(await ev("document.querySelectorAll('.pub-card').length"),0);
  await ev("location.hash='#carga'");
  await waitFor(()=>ev("!!document.querySelector('#pickVideos')"));
  await ev(`(()=>{const dt=new DataTransfer();for(const n of ['video 1.mp4','vide 5.mp4'])dt.items.add(new File(['fake'],n,{type:'video/mp4'}));const input=document.querySelector('#pickVideos');input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}));return true;})()`);
  await waitFor(()=>ev("document.querySelectorAll('.video-review-card video[controls]').length===2 && document.querySelector('#loadMsg').textContent!=='Analizando…'"));
  assert.equal(await ev("document.querySelectorAll('.video-review-card video[src^=blob]').length"),2);
  for(const size of [[1366,768],[1920,1080],[375,812]]){await cdp('Emulation.setDeviceMetricsOverride',{width:size[0],height:size[1],deviceScaleFactor:1,mobile:false});assert.equal(await ev("Array.from(document.querySelectorAll('.inline-video-player')).every(v=>v.getBoundingClientRect().height<=Math.min(innerHeight*.44,360)+2 && v.getBoundingClientRect().width<=440 && v.getBoundingClientRect().width>0)"),true);}
  await cdp('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false});
  await ev("document.querySelector('[data-action=wizard-next]').click()");
  await waitFor(()=>ev("!!document.querySelector('#pickCovers')"));
  await ev(`(async()=>{const c=document.createElement('canvas');c.width=16;c.height=16;const b=await new Promise(r=>c.toBlob(r,'image/png'));const dt=new DataTransfer();dt.items.add(new File([b],'portada 1.png',{type:'image/png'}));dt.items.add(new File([b],'portada 5.png',{type:'image/png'}));const input=document.querySelector('#pickCovers');input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}));return true;})()`);
  await waitFor(()=>ev("document.querySelectorAll('.cover-review-card img.loaded-cover').length===2 && document.querySelectorAll('.cover-review-card video[controls]').length===2"));
  await ev("document.querySelector('.cover-review-card [data-action^=\"cover-open:\"]').click()");
  await waitFor(()=>ev("document.getElementById('coverDialog')?.open===true"));
  assert.equal(await ev("document.querySelectorAll('.cover-row-thumb').length"),2);
  await ev("document.querySelector('.cover-row').dispatchEvent(new Event('pointerenter'))");
  assert.equal(await ev("document.querySelector('.cover-live-image img')?.src.startsWith('blob:')"),true);
  await ev("document.querySelector('[data-cover-row=\"3\"]').click()");
  await ev("document.querySelector('#coverConfirm').click()");
  await waitFor(()=>ev("document.querySelectorAll('.cover-review-card .cover-current strong')[0]?.textContent==='portada 5.png'"));
  await ev("Array.from(document.querySelectorAll('.cover-review-card [data-action^=\"cover-open:\"]'))[1].click()");
  await waitFor(()=>ev("document.getElementById('coverDialog')?.open===true"));
  await ev("document.querySelector('[data-cover-row=\"2\"]').click()");
  await ev("document.querySelector('#coverConfirm').click()");
  await waitFor(()=>ev("document.querySelectorAll('.cover-review-card .cover-current strong')[1]?.textContent==='portada 1.png'"));
  assert.equal(await ev("document.querySelector('#assetPreviewHost')===null"),true);
  await ev("document.querySelector('[data-action=wizard-next]').click()");
  await waitFor(()=>ev("!!document.querySelector('#pickSlides')"));
  await ev(`(async()=>{const dt=new DataTransfer();const c=document.createElement('canvas');c.width=16;c.height=16;const b=await new Promise(r=>c.toBlob(r,'image/png'));for(let i=10;i>=1;i--)dt.items.add(new File([b],'imagen '+i+'.png',{type:'image/png'}));const input=document.querySelector('#pickSlides');input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}));return true;})()`);
  await waitFor(()=>ev("document.querySelectorAll('img.slide-image').length===10 && document.querySelector('#loadMsg').textContent!=='Analizando…'"));
  assert.equal(await ev("document.querySelectorAll('.slide-sort-tile').length"),10);
  assert.equal(await ev("document.querySelector('#assetPreviewHost')===null && document.querySelector('.inventory-grid')===null"),true);
  await ev(`(()=>{const a=document.querySelector('[data-slide-position="8"]'),b=document.querySelector('[data-slide-position="2"]'),dt=new DataTransfer();a.dispatchEvent(new DragEvent('dragstart',{bubbles:true,cancelable:true,dataTransfer:dt}));b.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:dt}));return true;})()`);
  await waitFor(()=>ev("document.querySelector('[data-slide-position=\"2\"]').textContent.includes('imagen 8.png') && document.querySelector('[data-slide-position=\"8\"]').textContent.includes('imagen 2.png') && document.querySelector('#loadMsg').textContent!=='Analizando…'"));
  await ev("document.querySelector('[data-slide-position=\"2\"]').click();document.querySelector('[data-slide-position=\"8\"]').click()");
  await waitFor(()=>ev("document.querySelector('[data-slide-position=\"2\"]').textContent.includes('imagen 2.png') && document.querySelector('#loadMsg').textContent!=='Analizando…'"));

  await ev("document.querySelector('[data-action=wizard-next]').click()");
  await waitFor(()=>ev("!!document.querySelector('#pickCarouselVideo')"));
  await ev("document.querySelector('[data-action=wizard-next]').click()");
  await waitFor(()=>ev("!!document.querySelector('#pickSrts')"));
  await ev(`(()=>{const dt=new DataTransfer();const texts=['Las microrredes solares generan energía limpia para hogares y comunidades.','Los volcanes submarinos producen nuevas islas y modifican los ecosistemas marinos.'];for(let i=0;i<2;i++){dt.items.add(new File(['1\\n00:00:00,000 --> 00:00:04,000\\n'+texts[i]+'\\n'],['reel 1 español.srt','reel 5 español.srt'][i]));}const input=document.querySelector('#pickSrts');input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}));return true;})()`);
  await waitFor(()=>ev("document.querySelector('#loadMsg').textContent!=='Analizando…' && document.body.textContent.includes('reel 5 español.srt')"));
  assert.equal(await ev("document.querySelectorAll('.subtitle-review-card input[data-text-slot]').length"),6);
  assert.equal(await ev("Array.from(document.querySelectorAll('.subtitle-review-card video')).every(v=>v.getBoundingClientRect().height<=360+2)"),true);
  assert.equal(await ev("document.querySelector('#assetPreviewHost')===null"),true);
  await ev(`(()=>{const dt=new DataTransfer();dt.items.add(new File(['1\\n00:00:00,000 --> 00:00:04,000\\nThe solar microgrids provide clean energy.\\n'],'custom.srt'));const input=document.querySelector('#text-file-en-0');input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}));return true;})()`);
  await waitFor(()=>ev("document.querySelector('.subtitle-review-card').textContent.includes('custom.srt') && document.querySelector('#loadMsg').textContent!=='Analizando…'"));

  await ev("document.querySelector('[data-action=wizard-next]').click()");
  await waitFor(()=>ev("document.querySelectorAll('.publication-card').length===3"));
  assert.equal(await ev("document.querySelector('#assetPreviewHost')===null && document.querySelectorAll('.publication-card').length===3"),true);
  await ev("Array.from(document.querySelectorAll('.network-pick')).find(x=>x.dataset.action==='network-pick:0:facebook').click()");
  assert.equal(await ev("Array.from(document.querySelectorAll('.network-pick')).find(x=>x.dataset.action==='network-pick:0:facebook').getAttribute('aria-pressed')"),'false');

  await ev("Array.from(document.querySelectorAll('.network-pick')).find(x=>x.dataset.action==='network-pick:0:facebook').click()");


  await ev("location.hash='#vista-previa'");
  await waitFor(()=>ev("document.querySelectorAll('img.slide-image').length===10"));
  await ev("location.hash='#carga'");
  await waitFor(()=>ev("!!document.querySelector('#folder')"));
  await ev(`(async()=>{const dt=new DataTransfer();const c=document.createElement('canvas');c.width=16;c.height=16;const b=await new Promise(r=>c.toBlob(r,'image/png'));for(let i=1;i<=10;i++)dt.items.add(new File([b],String(i).padStart(3,'0')+'.png',{type:'image/png'}));const input=document.querySelector('#folder');input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}));return true;})()`);
  await waitFor(()=>ev("document.body.textContent.includes('10 imágenes') && !!document.querySelector('#consent') && document.querySelector('#loadMsg').textContent!=='Analizando…'"));
  await ev("document.querySelector('#consent').click()");
  await waitFor(()=>ev("!!document.querySelector('[data-action=schedule-start]:not(:disabled)')"));
  await ev("document.querySelector('[data-action=schedule-start]').click()");
  await waitFor(()=>ev("location.hash==='#calendario' && !!document.querySelector('.schedule-piece')"));
  assert.equal(await ev("document.querySelector('[data-action=schedule-approve]').disabled"),true);
  await waitFor(()=>ev("document.querySelector('.schedule-piece-cover img')?.naturalWidth===16 || document.querySelector('img.schedule-piece-cover')?.naturalWidth===16"));
  await ev("document.querySelector('[data-theme-choice=light]').click()");
  assert.equal(await ev("document.documentElement.dataset.theme"),'light');
  assert.equal(await ev("document.documentElement.dataset.themeMode"),'light');
  await cdp('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false});
  for(const route of routes){
    await ev('location.hash='+JSON.stringify(route));
    await waitFor(()=>ev("document.querySelector('#nav a[aria-current=page]')?.hash === "+JSON.stringify(route)));
    const overflow=await ev("document.documentElement.scrollWidth > innerWidth + 2");
    assert.equal(overflow,false,'light '+route+' horizontal overflow');
    await sleep(350);
    const shot=await cdp('Page.captureScreenshot',{format:'png'});
    await writeFile('visual-check/'+route.slice(1)+'-1280-day.png',Buffer.from(shot.data,'base64'));
  }
  await ev("document.querySelector('[data-theme-choice=auto]').click()");
  assert.equal(await ev("document.documentElement.dataset.themeMode"),'auto');
  assert.equal(await ev("['dark','light'].includes(document.documentElement.dataset.theme)"),true);
  await ev("document.querySelector('[data-theme-choice=dark]').click()");
  assert.equal(await ev("document.documentElement.dataset.theme"),'dark');
  assert.deepEqual(exceptions,[]);assert.deepEqual(violations,[]);
  console.log('Browser visual smoke passed: 56 route checks, local image preview, theme, no runtime exceptions or CSP violations.');
}finally{
  ws?.close();if(browser){browser.kill();await Promise.race([once(browser,'exit').catch(()=>{}),sleep(3000)]);}
  srv.closeAllConnections();srv.close();await rm(profile,{recursive:true,force:true,maxRetries:3});
}
