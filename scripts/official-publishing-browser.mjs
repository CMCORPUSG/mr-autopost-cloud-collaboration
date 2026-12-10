// Browser E2E of the real streaming client against an injected fake publisher. No provider calls.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createSimulationHttpServer } from '../src/integration/simulation-http.js';

const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(fn,limit=30000){const end=Date.now()+limit;while(Date.now()<end){
  try{const value=await fn();if(value)return value;}catch{}await wait(100);
}throw Error('BROWSER_E2E_TIMEOUT');}
const profile=await mkdtemp(join(tmpdir(),'autopost-publishing-browser-'));
const secret='unit-owner-secret-at-least-32-characters';
let observed=null;
const fake={async transfer({stream,contentLength,offset}){let bytes=0;
  for await(const chunk of stream)bytes+=chunk.length;
  observed={bytes,contentLength,offset};return {state:'transferred',remoteId:'abc12345678'};},
  async list(){return []},async approve(){return {}},async reconcileTransfer(){return {}},
  async captionsAndSchedule(){return {}},async reconcileRemote(){return {}},progress:()=>null};
const server=createSimulationHttpServer({demoOnly:true,localAccountCheck:true,
  credentialVault:{get:()=>null,set:()=>{},remove:()=>{}},officialPublishing:fake,ownerSecret:secret});
let chrome,ws,closeBrowser;
try{
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const origin=`http://127.0.0.1:${server.address().port}`;
 chrome=spawn(process.env.CHROME_BIN||'google-chrome',['--headless','--no-sandbox','--disable-dev-shm-usage',
   '--no-first-run','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:'ignore'});
 const port=await until(async()=>Number((await readFile(join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0]));
 const tab=await until(async()=>(await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(x=>x.type==='page'));
 ws=new WebSocket(tab.webSocketDebuggerUrl);await once(ws,'open');
 const pending=new Map(),networkFailures=[];let id=0;
 ws.addEventListener('message',e=>{const data=JSON.parse(e.data),task=pending.get(data.id);
   if(data.method==='Network.loadingFailed')networkFailures.push(data.params);
   if(task){pending.delete(data.id);data.error?task.reject(Error(data.error.message)):task.resolve(data.result);}});
 const cdp=(method,params={})=>new Promise((resolve,reject)=>{const key=++id;pending.set(key,{resolve,reject});
   ws.send(JSON.stringify({id:key,method,params}));setTimeout(()=>{if(pending.delete(key))reject(Error('CDP_TIMEOUT'));},10000).unref();});
 closeBrowser=async()=>{ws.send(JSON.stringify({id:++id,method:'Browser.close'}));await wait(300);};
 await cdp('Runtime.enable');await cdp('Page.enable');await cdp('Network.enable');await cdp('Page.navigate',{url:origin});
 await until(async()=>{const r=await cdp('Runtime.evaluate',{expression:'document.readyState === "complete"',returnByValue:true});
   return r.result.value;});
 const expression=`(async()=>{const api=await import('/src/integration-client.js');
   api.setPublishingOwnerSecret(${JSON.stringify(secret)});
   const file=new File(['unit'],'unit.mp4',{type:'video/mp4'});const progress=[];
   const originalFetch=window.fetch;window.fetch=(...args)=>originalFetch(...args).catch(error=>{window.uploadError=error.message;throw error;});
   try{const result=await api.transferOfficialMedia({brandId:'brand-1',id:'11111111-1111-1111-1111-111111111111',
     file,onProgress:(read,total)=>progress.push([read,total])});return {result,progress};}
   catch(error){return {error:error.code,detail:window.uploadError,progress};}})()`;
 const evaluated=await cdp('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
 if(evaluated.exceptionDetails)throw Error(JSON.stringify(evaluated.exceptionDetails));
 assert.equal(evaluated.result.value?.result?.state,'transferred',JSON.stringify({value:evaluated.result.value,networkFailures,observed}));
 assert.deepEqual(observed,{bytes:4,contentLength:4,offset:0});
 assert.deepEqual(evaluated.result.value.progress.at(-1),[4,4]);
 process.stdout.write('Browser streaming E2E passed with fake publisher; no official API call.\n');
}finally{
 try{await closeBrowser?.();}catch{}try{ws?.close();}catch{}
 try{chrome?.kill();if(chrome?.exitCode===null)await once(chrome,'exit');}catch{}
 server.connectionMonitor?.stop();await new Promise(resolve=>server.close(resolve));
 for(let attempt=0;attempt<20;attempt++){try{await rm(profile,{recursive:true,force:true});break;}
   catch(error){if(!['EBUSY','ENOTEMPTY','EPERM'].includes(error.code)||attempt===19)throw error;await wait(250);}}
}
