import test from 'node:test';
import assert from 'node:assert/strict';
import { createSimulationHttpServer } from '../src/integration/simulation-http.js';

test('HTTP E2E with fake publisher: owner gate, CSRF, origin, raw streaming and no media persistence',async()=>{
 const calls=[];
 const fake={
  async approve(body){calls.push(['approve',body]);return {publications:[{id:'11111111-1111-1111-1111-111111111111',state:'approved'}]};},
  async transfer({stream,contentLength,...args}){let bytes=0;for await(const chunk of stream)bytes+=chunk.length;
    calls.push(['transfer',{...args,bytes,contentLength}]);return {state:'transferred',remoteId:'abc12345678'};},
  async list(){return []},async reconcileTransfer(){return {}},async captionsAndSchedule(){return {}},
  async reconcileRemote(){return {}}
 };
 const vault={get:()=>null,set:()=>{},remove:()=>{}};
 const server=createSimulationHttpServer({demoOnly:true,localAccountCheck:true,credentialVault:vault,
  officialPublishing:fake,ownerSecret:'unit-owner-secret-at-least-32-characters'});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const base=`http://127.0.0.1:${server.address().port}`;
 try{
  const bootstrap=await fetch(base+'/api/v1/demo/bootstrap');
  const cookie=bootstrap.headers.get('set-cookie').split(';')[0];const {csrf}=await bootstrap.json();
  const headers={cookie,origin:base,'content-type':'application/json','x-csrf-token':csrf};
  const request=(path,extra={})=>fetch(base+path,{method:'POST',headers:{...headers,...extra},body:'{}'});
  const noOwner=await request('/api/v1/local/publishing/approve');assert.equal(noOwner.status,403);
  const noCsrf=await request('/api/v1/local/publishing/approve',{'x-csrf-token':'wrong',
    'x-mr-owner-secret':'unit-owner-secret-at-least-32-characters'});assert.equal(noCsrf.status,403);
  const badOrigin=await request('/api/v1/local/publishing/approve',{origin:'https://evil.invalid',
    'x-mr-owner-secret':'unit-owner-secret-at-least-32-characters'});assert.equal(badOrigin.status,403);
  const good=await request('/api/v1/local/publishing/approve',{'x-mr-owner-secret':'unit-owner-secret-at-least-32-characters'});
  assert.equal(good.status,200);assert.equal(calls.length,1);
  const media=await fetch(base+'/api/v1/local/publishing/transfer/11111111-1111-1111-1111-111111111111',{
    method:'POST',headers:{cookie,origin:base,'x-csrf-token':csrf,'x-mr-owner-secret':'unit-owner-secret-at-least-32-characters',
      'x-mr-brand-id':'brand-1','x-mr-media-size':'4','content-type':'application/octet-stream'},body:Buffer.from('unit')});
  assert.equal(media.status,200);assert.equal((await media.json()).state,'transferred');
  assert.equal(calls[1][1].bytes,4);assert.equal(calls[1][1].contentLength,4);
  assert.equal(JSON.stringify(calls).includes('unit-owner-secret'),false);
 }finally{server.connectionMonitor?.stop();await new Promise(resolve=>server.close(resolve));}
});
