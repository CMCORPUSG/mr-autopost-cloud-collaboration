import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { createYoutubePublisher } from '../src/integration/youtube-publisher.js';

const channel = 'UC' + 'a'.repeat(22);
const video = 'abc12345678';
const scopes = ['https://www.googleapis.com/auth/youtube.upload','https://www.googleapis.com/auth/youtube.force-ssl'];
const vault = () => { const data=new Map([['social:brand-1:youtube',{token:'unit-access-token-123',
  accounts:[{id:channel,name:'Unit'}],oauth:{clientId:'unit.apps.googleusercontent.com',
    clientSecret:'unit-secret-123',refreshToken:'unit-refresh',scopes,expiresAt:Date.parse('2031-01-01T00:00:00Z')}}]]);
  return {get:k=>structuredClone(data.get(k)??null),set:(k,v)=>data.set(k,structuredClone(v))}; };
const response=(body,status=200,headers={})=>({ok:status>=200&&status<300,status,
  headers:new Headers(headers),json:async()=>body});

test('YouTube contract: private resumable upload, bounded direct bytes, official schedule and ownership',async()=>{
 const store=vault(),calls=[];
 const fetchImpl=async(url,opt={})=>{
  calls.push({url,opt});
  if(url.includes('/channels?'))return response({items:[{id:channel,snippet:{title:'Unit'}}]});
  if(url.includes('uploadType=resumable'))return response({},200,{location:'https://www.googleapis.com/upload/youtube/v3/videos?upload_id=unit'});
  if(url.includes('upload_id=unit')){
   if(opt.headers?.['Content-Length']==='0')return response({},308,{range:'bytes=0-1'});
   let bytes=0;for await(const chunk of opt.body)bytes+=chunk.length;
   assert.equal(bytes,4);assert.equal(opt.headers['Content-Range'],'bytes 0-3/4');
   return response({id:video,status:{privacyStatus:'private'}});
  }
  if(url.includes('/videos?')&&opt.method==='GET')return response({items:[{id:video,
    snippet:{channelId:channel,categoryId:'22',title:'Unit'},status:{privacyStatus:'private'}}]});
  if(url.includes('/videos?')&&opt.method==='PUT')return response({id:video,
    status:{publishAt:'2030-01-02T00:00:00.000Z',privacyStatus:'private'}});
  throw Error('unexpected URL '+url);
 };
 const p=createYoutubePublisher({vault:store,fetchImpl,now:()=>Date.parse('2029-12-01T00:00:00Z')});
 await p.begin({storageChannelId:'brand-1',accountId:channel,title:'Unit',description:'Approved',
   byteCount:4,mimeType:'video/mp4',audienceMadeForKids:false,containsSyntheticMedia:true,sessionKey:'pub-1'});
 assert.equal(store.get('publish:upload:pub-1').byteCount,4);
 assert.equal(JSON.parse(calls.find(c=>c.url.includes('uploadType=resumable')).opt.body).status.privacyStatus,'private');
 assert.equal(JSON.parse(calls.find(c=>c.url.includes('uploadType=resumable')).opt.body).status.containsSyntheticMedia,true);
 assert.deepEqual(await p.status({storageChannelId:'brand-1',accountId:channel,sessionKey:'pub-1'}),
   {status:'incomplete',offset:2});
 const uploaded=await p.transfer({storageChannelId:'brand-1',accountId:channel,sessionKey:'pub-1',
   stream:Readable.from([Buffer.from('unit')])});
 assert.deepEqual(uploaded,{status:'transferred',remoteId:video});
 const scheduled=await p.schedule({storageChannelId:'brand-1',accountId:channel,remoteId:video,
   audienceMadeForKids:false,containsSyntheticMedia:true,scheduledFor:'2030-01-02T00:00:00.000Z'});
 assert.equal(scheduled.remoteStatus,'scheduled');
 const put=calls.find(c=>c.opt.method==='PUT'&&c.url.includes('/youtube/v3/videos?')&&!c.url.includes('/upload/'));
 assert.equal(JSON.parse(put.opt.body).status.privacyStatus,'private');
 assert.equal(JSON.parse(put.opt.body).snippet,undefined);
 assert.equal(JSON.parse(put.opt.body).status.containsSyntheticMedia,true);
});

test('YouTube write gate rejects read-only scopes and wrong channel before upload',async()=>{
 const store=vault();store.set('social:brand-1:youtube',{...store.get('social:brand-1:youtube'),oauth:{
   ...store.get('social:brand-1:youtube').oauth,scopes:['https://www.googleapis.com/auth/youtube.readonly']}});
 let calls=0;const p=createYoutubePublisher({vault:store,fetchImpl:async()=>{calls++;return response({items:[{id:channel}]});}});
 await assert.rejects(()=>p.credential({storageChannelId:'brand-1',accountId:channel,captions:true}),{code:'PUBLISH_SCOPE_MISSING'});
 assert.equal(calls,0);
 store.set('social:brand-1:youtube',{...store.get('social:brand-1:youtube'),oauth:{
   ...store.get('social:brand-1:youtube').oauth,scopes}});
 await assert.rejects(()=>p.credential({storageChannelId:'brand-1',accountId:'UC'+'b'.repeat(22)}),{code:'DESTINATION_NOT_AUTHORIZED'});
});

test('YouTube remote timeout stays uncertain; invalid resumable location is rejected',async()=>{
 const store=vault();let uploadCalls=0;
 const p=createYoutubePublisher({vault:store,fetchImpl:async(url)=>{
  if(url.includes('/channels?'))return response({items:[{id:channel,snippet:{title:'Unit'}}]});
  uploadCalls++;return response({},200,{location:'https://evil.example/upload/youtube/v3/videos'});
 }});
 await assert.rejects(()=>p.begin({storageChannelId:'brand-1',accountId:channel,title:'Unit',description:'',
   byteCount:4,mimeType:'video/mp4',audienceMadeForKids:false,containsSyntheticMedia:false,
   sessionKey:'pub-1'}),{code:'UPLOAD_SESSION_INVALID'});
 assert.equal(uploadCalls,1);assert.equal(store.get('publish:upload:pub-1'),null);
});

test('expired OAuth refreshes before write and a rejected refresh cannot initiate upload',async()=>{
 const store=vault();const old=store.get('social:brand-1:youtube');
 store.set('social:brand-1:youtube',{...old,oauth:{...old.oauth,expiresAt:1}});
 let tokenCalls=0,uploadCalls=0;
 const p=createYoutubePublisher({vault:store,fetchImpl:async(url)=>{
  if(url==='https://oauth2.googleapis.com/token'){tokenCalls++;return response({error:'invalid_grant'},400);}
  uploadCalls++;return response({items:[{id:channel}]});
 }});
 await assert.rejects(()=>p.begin({storageChannelId:'brand-1',accountId:channel,title:'Unit',description:'Approved',
   byteCount:4,mimeType:'video/mp4',audienceMadeForKids:false,containsSyntheticMedia:false,sessionKey:'pub-1'}),
  {code:'OAUTH_REAUTH_REQUIRED'});
 assert.equal(tokenCalls,1);assert.equal(uploadCalls,0);
});

test('official 429 is a rate limit, never a successful transfer',async()=>{
 const store=vault();const p=createYoutubePublisher({vault:store,fetchImpl:async(url)=>
  url.includes('/channels?')?response({items:[{id:channel,snippet:{title:'Unit'}}]}):response({},429)});
 await assert.rejects(()=>p.begin({storageChannelId:'brand-1',accountId:channel,title:'Unit',description:'Approved',
   byteCount:4,mimeType:'video/mp4',audienceMadeForKids:false,containsSyntheticMedia:false,sessionKey:'pub-1'}),
  {code:'API_RATE_LIMIT'});
 assert.equal(store.get('publish:upload:pub-1'),null);
});
