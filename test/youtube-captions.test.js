import test from 'node:test';import assert from 'node:assert/strict';
import {uploadYoutubeCaptions} from '../src/integration/youtube-captions.js';
const videoId='abcdefghijk',channelId='UC'+'a'.repeat(22),token='fake-token-123456';
const srt=Buffer.from('1\n00:00:00,000 --> 00:00:02,000\nHola\n').toString('base64');
const input={videoId,channelId,token,tracks:{es:srt,en:srt},confirmed:true};
function mock({wrong=false,existing=false,uncertain=false}={}){
 const tracks=existing?[{id:'es0',snippet:{language:'es',status:'serving',trackKind:'standard'}}]:[];const posts=[];
 const fetch=async(url,opt)=>{
  assert.equal(opt.headers.Authorization,'Bearer '+token);
  let result;
  if(url.includes('/channels?'))result={items:[{id:channelId}]};
  else if(url.includes('/videos?'))result={items:[{id:videoId,snippet:{channelId:wrong?'wrong':channelId,title:'Test'}}]};
  else if(opt.method==='POST'){
   posts.push(opt.body.toString());if(uncertain)throw Error('timeout');
   const meta=JSON.parse(opt.body.toString().split('\r\n\r\n')[1].split('\r\n--')[0]);const id=meta.snippet.language+'1';
   tracks.push({id,snippet:{language:meta.snippet.language,status:'serving'}});result={id};
  }else result={items:[...tracks]};
  return {ok:true,json:async()=>result};
 };return {fetch,posts};
}
test('uploads ES EN independently and verifies remote track status',async()=>{const m=mock();const r=await uploadYoutubeCaptions(input,m.fetch);assert.equal(m.posts.length,2);assert.ok(r.serving);assert.equal(r.publicationConfirmed,false);assert.ok(m.posts.every(x=>x.includes('00:00:02,000')));});
test('never overwrites existing manual tracks or uploads to foreign video',async()=>{const m=mock({existing:true});assert.equal((await uploadYoutubeCaptions(input,m.fetch)).results[0].status,'existing');assert.equal(m.posts.length,1);const n=mock({wrong:true});await assert.rejects(()=>uploadYoutubeCaptions(input,n.fetch),{code:'VIDEO_NOT_OWNED'});assert.equal(n.posts.length,0);});
test('requires approval and valid captions; uncertain POST stops without retry',async()=>{const m=mock({uncertain:true});await assert.rejects(()=>uploadYoutubeCaptions({...input,confirmed:false},m.fetch));await assert.rejects(()=>uploadYoutubeCaptions({...input,tracks:{es:srt,en:'eA=='}},m.fetch));assert.equal(m.posts.length,0);const r=await uploadYoutubeCaptions(input,m.fetch);assert.equal(m.posts.length,1);assert.equal(r.results[0].code,'UPLOAD_UNCERTAIN');assert.equal(r.serving,false);});
