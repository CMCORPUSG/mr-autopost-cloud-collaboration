import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { createOfficialPublishing } from '../src/integration/official-publishing.js';

const channel='UC'+'a'.repeat(22);
const video='abc12345678';
const sha=value=>createHash('sha256').update(value).digest('hex');
const at=new Date(Date.now()+3600000).toISOString();
const base={network:'youtube',format:'video',contentDigest:sha('unit'),mediaBytes:4,mimeType:'video/mp4',
  accountId:channel,storageChannelId:'demo',title:'Approved title',description:'Approved description',
  publishVisibility:'public',audienceMadeForKids:false,containsSyntheticMedia:false,scheduledFor:at};

function fixture({ambiguous=false}={}){
 const rows=new Map(),byKey=new Map(),calls={credential:0,begin:0,transfer:0,status:0,schedule:0,observe:0};
 const account={platform:'youtube',remoteId:channel,storageChannelId:'demo',power:'ON'};
 const brands={getBrand:id=>id==='brand-1'?{id,accounts:[account]}:null,
  listBrands:()=>({brands:[{id:'brand-1',accounts:[account]},...(ambiguous?[{id:'brand-2',accounts:[account]}]:[])]})};
 const store={
  async approveBatch(items){return {batchId:'unit-batch',publications:items.map(r=>{
    const old=byKey.get(r.idempotencyKey);if(old){if(old.title!==r.title||old.scheduled_for!==r.scheduledFor)throw Object.assign(Error('conflict'),{code:'IDEMPOTENCY_CONFLICT'});
      return {id:old.id,state:old.state,created:false};}
    const row={id:`pub-${rows.size+1}`,brand_id:r.brandId,storage_channel_id:r.storageChannelId,
      platform:r.platform,format:r.format,remote_account_id:r.accountId,idempotency_key:r.idempotencyKey,
      content_digest:r.contentDigest,media_bytes:r.mediaBytes,mime_type:r.mimeType,title:r.title,
      description:r.description,scheduled_for:r.scheduledFor,state:'approved',remote_id:null};
    rows.set(row.id,row);byKey.set(r.idempotencyKey,row);return {id:row.id,state:row.state,created:true};})};},
  async get(brandId,id){const r=rows.get(id);return r?.brand_id===brandId?{...r}:null;},
  async list(brandId){return [...rows.values()].filter(r=>r.brand_id===brandId);},
  async change({brandId,id,from,to,remoteId,errorCode}){const row=rows.get(id);
    if(row.brand_id!==brandId||!from.includes(row.state))throw Object.assign(Error('conflict'),{code:'STATE_CONFLICT'});
    row.state=to;row.remote_id=remoteId??row.remote_id;row.last_error_code=errorCode??null;return {...row};},
  async claimDue(){return null;}
 };
 const youtube={
  async credential(){calls.credential++;return 'unit-access-token-123';},
  async begin(){calls.begin++;},
  async transfer({stream}){calls.transfer++;for await(const _ of stream){}return {status:'transferred',remoteId:video};},
  async status(){calls.status++;return {status:'incomplete',offset:0};},
  async schedule(){calls.schedule++;return {source:'official_api',remoteId:video,remoteStatus:'scheduled',
    scheduledFor:at,observedAt:new Date().toISOString()};},
  async observe(){calls.observe++;return {source:'official_api',remoteId:video,remoteStatus:'scheduled',
    scheduledFor:at,observedAt:new Date().toISOString()};}
 };
 const engine=createOfficialPublishing({store,brandManager:brands,youtube,vault:{get:()=>null},
  idempotencySecret:'test-only-hmac-secret-longer-than-32-characters'});
 return {engine,store,youtube,rows,calls,account};
}

test('approved YouTube batch is idempotent across engine calls and title mutation conflicts',async()=>{
 const f=fixture();const first=await f.engine.approve({brandId:'brand-1',rows:[base],approved:true});
 const second=await f.engine.approve({brandId:'brand-1',rows:[base],approved:true});
 assert.equal(first.publications[0].created,true);assert.equal(second.publications[0].created,false);
 assert.equal(first.publications[0].id,second.publications[0].id);
 await assert.rejects(()=>f.engine.approve({brandId:'brand-1',rows:[{...base,title:'Changed'}],approved:true}),
  {code:'IDEMPOTENCY_CONFLICT'});
 await assert.rejects(()=>f.engine.approve({brandId:'brand-1',rows:[{...base,scheduledFor:new Date(Date.parse(at)+3600000).toISOString()}],approved:true}),{code:'IDEMPOTENCY_CONFLICT'});
 await assert.rejects(()=>f.engine.approve({brandId:'brand-1',rows:[base,base],approved:true}),{code:'DUPLICATE_BATCH_MEDIA'});
 assert.equal(f.rows.size,1);
});

test('permission, destination, brand and unsupported platform fail before durable approval',async()=>{
 const f=fixture();
 await assert.rejects(()=>f.engine.approve({brandId:'brand-1',rows:[base],approved:false}),{code:'APPROVAL_REQUIRED'});
 await assert.rejects(()=>f.engine.approve({brandId:'brand-2',rows:[base],approved:true}),{code:'BRAND_NOT_FOUND'});
 await assert.rejects(()=>f.engine.approve({brandId:'brand-1',rows:[{...base,accountId:'UC'+'b'.repeat(22)}],approved:true}),
  {code:'DESTINATION_NOT_AUTHORIZED'});
 await assert.rejects(()=>f.engine.approve({brandId:'brand-1',rows:[{...base,network:'tiktok'}],approved:true}),
  {code:'PUBLISH_PAYLOAD_INVALID'});
 await assert.rejects(()=>f.engine.approve({brandId:'brand-1',rows:[{...base,publishVisibility:'private'}],approved:true}),
  {code:'PUBLISH_PAYLOAD_INVALID'});
 assert.equal(f.rows.size,0);
 const ambiguous=fixture({ambiguous:true});
 await assert.rejects(()=>ambiguous.engine.approve({brandId:'brand-1',rows:[base],approved:true}),
  {code:'DESTINATION_AMBIGUOUS'});
});

test('direct transfer verifies digest and distinguishes accepted upload from schedule and publication',async()=>{
 const f=fixture();const batch=await f.engine.approve({brandId:'brand-1',rows:[base],approved:true});
 const id=batch.publications[0].id;
 assert.deepEqual(await f.engine.transfer({brandId:'brand-1',id,stream:Readable.from([Buffer.from('unit')]),
   contentLength:4}),{state:'transferred',remoteId:video});
 assert.equal(f.rows.get(id).state,'transferred');assert.equal(f.calls.begin,1);assert.equal(f.calls.transfer,1);
 await assert.rejects(()=>f.engine.transfer({brandId:'brand-1',id,stream:Readable.from([Buffer.from('unit')]),
   contentLength:4}),{code:'TRANSFER_STATE_CONFLICT'});
 assert.equal(f.calls.transfer,1);
});

test('ambiguous transport result never starts a second upload without remote status reconciliation',async()=>{
 const f=fixture();const id=(await f.engine.approve({brandId:'brand-1',rows:[base],approved:true})).publications[0].id;
 f.youtube.transfer=async({stream})=>{f.calls.transfer++;for await(const _ of stream){}
   throw Object.assign(Error('lost response'),{code:'UPLOAD_UNCERTAIN'});};
 await assert.rejects(()=>f.engine.transfer({brandId:'brand-1',id,stream:Readable.from([Buffer.from('unit')]),
   contentLength:4}),{code:'UPLOAD_UNCERTAIN'});
 assert.equal(f.rows.get(id).state,'transfer_uncertain');assert.equal(f.calls.begin,1);
 const checked=await f.engine.reconcileTransfer('brand-1',id);
 assert.equal(checked.resumeOffset,0);assert.equal(f.calls.status,1);assert.equal(f.calls.transfer,1);
});

test('remote scheduling timeout is read-only reconciled, never repeated',async()=>{
 const f=fixture();const id=(await f.engine.approve({brandId:'brand-1',rows:[base],approved:true})).publications[0].id;
 f.rows.get(id).state='captions_verified';f.rows.get(id).remote_id=video;
 f.youtube.schedule=async()=>{f.calls.schedule++;throw Object.assign(Error('timeout'),{code:'SCHEDULE_UNCERTAIN'});};
 await assert.rejects(()=>f.engine.schedule('brand-1',id),{code:'SCHEDULE_UNCERTAIN'});
 assert.equal(f.rows.get(id).state,'schedule_uncertain');
 const checked=await f.engine.reconcileRemote('brand-1',id);
 assert.equal(checked.state,'remote_scheduled');assert.equal(f.calls.schedule,1);assert.equal(f.calls.observe,1);
});

test('unverified remote completion and partial resume cannot advance to scheduling',async()=>{
 const f=fixture();const id=(await f.engine.approve({brandId:'brand-1',rows:[base],approved:true})).publications[0].id;
 f.rows.get(id).state='transfer_uncertain';
 await assert.rejects(()=>f.engine.transfer({brandId:'brand-1',id,offset:2,contentLength:2,stream:Readable.from([Buffer.from('it')])}),{code:'TRANSFER_PARTIAL_REVIEW_REQUIRED'});
 f.youtube.status=async()=>({status:'transferred',remoteId:video});
 await assert.rejects(()=>f.engine.reconcileTransfer('brand-1',id),{code:'TRANSFER_INTEGRITY_UNVERIFIED'});
 assert.equal(f.rows.get(id).state,'action_required');assert.equal(f.calls.schedule,0);
});
