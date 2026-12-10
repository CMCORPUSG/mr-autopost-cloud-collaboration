import {randomBytes} from 'node:crypto';
import {validateSrt} from '../../web/src/srt.js';
const fail=(code,status=400)=>Object.assign(new Error(code),{code,status});
const host='https://youtube.googleapis.com';
const nameFor={es:'Español',en:'English'};
const max=200*1024;
function parseTrack(raw,lang){
 if(typeof raw!=='string'||raw.length>Math.ceil(max/3)*4||!/^[A-Za-z0-9+/]+={0,2}$/.test(raw))throw fail('INVALID_SRT');
 const bytes=Buffer.from(raw,'base64');
 if(!bytes.length||bytes.length>max||bytes.toString('base64')!==raw)throw fail('INVALID_SRT');
 if(!validateSrt(bytes.toString('utf8')).ok)throw fail('INVALID_SRT_'+lang.toUpperCase());
 return bytes;
}
export async function uploadYoutubeCaptions({token,videoId,channelId,tracks,confirmed}={},fetchImpl=globalThis.fetch){
 if(confirmed!==true||typeof token!=='string'||token.length<12||token.length>8192||/[\s\x00-\x1f]/.test(token)||typeof videoId!=='string'||!/^[A-Za-z0-9_-]{11}$/.test(videoId)||typeof channelId!=='string'||!/^UC[A-Za-z0-9_-]{22}$/.test(channelId))throw fail('APPROVAL_OR_DESTINATION_REQUIRED');
 if(!tracks||typeof tracks!=='object'||Object.keys(tracks).sort().join(',')!=='en,es')throw fail('BOTH_SRT_REQUIRED');
 const parsed={es:parseTrack(tracks.es,'es'),en:parseTrack(tracks.en,'en')};
 async function call(path,options={}){
  let r;try{r=await fetchImpl(host+path,{...options,redirect:'error',signal:AbortSignal.timeout(30000),headers:{Authorization:'Bearer '+token,...options.headers}});}catch{throw fail(options.method==='POST'?'UPLOAD_UNCERTAIN':'PROVIDER_UNAVAILABLE',502);}
  if(!r.ok)throw fail(r.status===409?'CAPTION_EXISTS':r.status===401||r.status===403?'TOKEN_OR_PERMISSION_INVALID':options.method==='POST'?'UPLOAD_NOT_CONFIRMED':'PROVIDER_REQUEST_FAILED',r.status===401||r.status===403?403:502);
  try{return await r.json();}catch{throw fail(options.method==='POST'?'UPLOAD_UNCERTAIN':'PROVIDER_RESPONSE_INVALID',502);}
 }
 const mine=await call('/youtube/v3/channels?part=id&mine=true&maxResults=50');
 if(!(mine.items??[]).some(x=>x.id===channelId))throw fail('CHANNEL_NOT_AUTHORIZED',403);
 const videos=await call('/youtube/v3/videos?part=snippet&id='+videoId);
 const video=videos.items?.find(x=>x.id===videoId&&x.snippet?.channelId===channelId);
 if(!video)throw fail('VIDEO_NOT_OWNED',403);
 const list=()=>call('/youtube/v3/captions?part=id%2Csnippet&videoId='+videoId);
 const before=await list();
 const results=[];
 for(const lang of ['es','en']){
  const existing=(before.items??[]).find(x=>x.snippet?.language===lang&&x.snippet?.trackKind!=='ASR');
  if(existing){results.push({language:lang,id:existing.id,status:'existing',trackStatus:existing.snippet?.status??'unknown'});continue;}
  const boundary='mr_'+randomBytes(20).toString('hex');
  const meta=JSON.stringify({snippet:{videoId,language:lang,name:nameFor[lang],isDraft:false}});
  const body=Buffer.concat([Buffer.from('--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'+meta+'\r\n--'+boundary+'\r\nContent-Type: application/octet-stream\r\n\r\n'),parsed[lang],Buffer.from('\r\n--'+boundary+'--\r\n')]);
  try{
   const uploaded=await call('/upload/youtube/v3/captions?part=snippet&uploadType=multipart',{method:'POST',headers:{'Content-Type':'multipart/related; boundary='+boundary},body});
   if(!uploaded.id){results.push({language:lang,status:'uncertain'});break;}
   results.push({language:lang,id:uploaded.id,status:'accepted'});
  }catch(e){results.push({language:lang,status:'needs_review',code:e.code});break;}
 }
 try{
  const observed=await list();
  for(const r of results){
   const match=(observed.items??[]).find(x=>x.id&&x.id===r.id&&x.snippet?.language===r.language);
   if(match){r.trackStatus=match.snippet.status??'unknown';if(r.status==='accepted')r.status='verified_remote';}
  }
 }catch{/* Accepted is not serving; no blind retry. */}
 return {videoId,channelId,title:String(video.snippet.title??''),results,serving:results.length===2&&results.every(r=>r.trackStatus==='serving'),publicationConfirmed:false};
}
