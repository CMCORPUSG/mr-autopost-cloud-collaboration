// Official ChatGPT account sign-in for personal local tools.
// https://developers.openai.com/siwc/token-sharing-open-source/sign-in
import {randomBytes,randomUUID,createHash,createPublicKey,verify} from 'node:crypto';
const ISSUER='https://auth.openai.com',RESOURCE='https://api.openai.com/v1';
const HOST='siwc:host:v1',PROFILES='siwc:profiles:v1';
const SCOPE='openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
const fail=(code,status=400)=>Object.assign(new Error(code),{code,status});
const rnd=()=>randomBytes(32).toString('base64url');
const str=v=>typeof v==='string'&&v.length>0&&v.length<=65536;
const clientOk=v=>typeof v==='string'&&/^oaiapp_[A-Za-z0-9_-]{1,250}$/.test(v);
export function createChatGptLocalOAuth({vault,fetchImpl=globalThis.fetch,sessionActive=()=>true,now=Date.now}={}){
 if(!vault?.get||!vault?.set)throw fail('SIWC_VAULT_REQUIRED');
 const pending=new Map();let busy=false;
 const read=()=>vault.get(PROFILES)??{active:null,profiles:[]};
 const save=s=>vault.set(PROFILES,s);
 const active=()=>{const s=read();return s.profiles.find(p=>p.clientId===s.active)??null;};
 const sharing=p=>!!(p?.scopes?.includes('chatgpt.tokens.use.direct')&&p.scopes.includes('resource.invoke'));
 const status=()=>{const s=read();return {active:s.active,profiles:s.profiles.map(p=>({clientId:p.clientId,email:p.email??null,name:p.name??null,connected:!!p.accessToken&&p.expiresAt>now(),renewable:!!p.refreshToken,sharing:sharing(p),expiresAt:p.expiresAt??null,verifiedAt:p.verifiedAt??null})),inferenceVerified:false};};
 async function getJson(url,opts={}){
  let r;try{r=await fetchImpl(url,{...opts,redirect:'error',signal:AbortSignal.timeout(15000)});}catch{throw fail('SIWC_PROVIDER_UNAVAILABLE',502);}
  if(!r.ok)throw fail(r.status===429?'SIWC_QUOTA':r.status===401||r.status===403?'SIWC_REAUTH_REQUIRED':'SIWC_PROVIDER_REJECTED');
  try{return await r.json();}catch{throw fail('SIWC_RESPONSE_INVALID');}
 }
 const exchange=values=>getJson(ISSUER+'/api/accounts/oauth/token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({...values,resource:RESOURCE})});
 async function identity(jwt,client,nonce){
  try{
   if(!str(jwt))throw Error();const parts=jwt.split('.');if(parts.length!==3)throw Error();
   const h=JSON.parse(Buffer.from(parts[0],'base64url')),p=JSON.parse(Buffer.from(parts[1],'base64url'));
   if(h.alg!=='RS256'||!str(h.kid))throw Error();
   const jwks=await getJson(ISSUER+'/.well-known/jwks.json');
   const keys=(jwks.keys??[]).filter(k=>k.kid===h.kid);
   if(keys.length!==1)throw Error();const k=keys[0];
   if(k.kty!=='RSA'||(k.alg&&k.alg!=='RS256')||(k.use&&k.use!=='sig')||(k.key_ops&&!k.key_ops.includes('verify')))throw Error();
   const key=createPublicKey({key:k,format:'jwk'});
   if((key.asymmetricKeyDetails?.modulusLength??0)<2048||!verify('RSA-SHA256',Buffer.from(parts[0]+'.'+parts[1]),key,Buffer.from(parts[2],'base64url')))throw Error();
   const t=now()/1000,aud=Array.isArray(p.aud)?p.aud:[p.aud];
   if(p.iss!==ISSUER||!aud.includes(client)||(aud.length>1&&p.azp!==client)||!str(p.sub)||!Number.isFinite(p.exp)||p.exp<=t-5||!Number.isFinite(p.iat)||p.iat>t+5||(p.nbf!==undefined&&(!Number.isFinite(p.nbf)||p.nbf>t+5))||(nonce!==null&&p.nonce!==nonce))throw Error();
   return p;
  }catch(e){if(e.code==='SIWC_PROVIDER_UNAVAILABLE')throw e;throw fail('SIWC_IDENTITY_INVALID');}
 }
 function begin({host,sessionId,profileId=null}){
  if(busy)throw fail('SIWC_BUSY',409);
  if(!/^127\.0\.0\.1:\d+$/.test(host)||!sessionActive(sessionId))throw fail('SIWC_LOCAL_ONLY',403);
  for(const [k,v] of pending)if(v.expires<=now()||v.sessionId===sessionId)pending.delete(k);
  if(pending.size>=20)throw fail('SIWC_BUSY',409);
  const s=read(),old=profileId?s.profiles.find(p=>p.clientId===profileId):null;
  if(profileId&&!old)throw fail('SIWC_PROFILE_UNKNOWN');
  if(!old&&s.profiles.length>=12)throw fail('SIWC_PROFILE_LIMIT');
  let hostId=vault.get(HOST);if(!hostId){hostId='urn:uuid:'+randomUUID();vault.set(HOST,hostId);}
  const state=rnd(),nonce=rnd(),verifier=rnd(),redirect='http://'+host+'/auth/callback';
  const q=new URLSearchParams({client_id:old?.clientId??'dynamic_agent_client',ext_agent_host_id:hostId,response_type:'code',redirect_uri:redirect,scope:SCOPE,resource:RESOURCE,state,nonce,code_challenge_method:'S256',code_challenge:createHash('sha256').update(verifier).digest('base64url')});
  if(!old)q.set('agent_name_hint','MR AUTOPOST CLOUD');
  if(old?.email)q.set('login_hint',old.email);
  pending.set(state,{host,sessionId,nonce,verifier,redirect,old:old?{clientId:old.clientId,subject:old.subject}:null,expires:now()+600000,result:'pending'});
  return {state,url:ISSUER+'/api/accounts/authorize?'+q};
 }
 function tokenFields(t,previous={}){
  if(!str(t.access_token)||String(t.token_type).toLowerCase()!=='bearer'||!Number.isFinite(t.expires_in)||t.expires_in<=0||t.expires_in>86400*365)throw fail('SIWC_RESPONSE_INVALID');
  return {accessToken:t.access_token,refreshToken:str(t.refresh_token)?t.refresh_token:previous.refreshToken??null,idToken:str(t.id_token)?t.id_token:previous.idToken??null,expiresAt:now()+t.expires_in*1000,scopes:t.scope===undefined?previous.scopes??[]:String(t.scope).split(/\s+/).filter(Boolean)};
 }
 async function complete({host,state,code,error,clientId}){
  const a=pending.get(state);
  if(!a||a.host!==host||a.expires<=now()||a.result!=='pending'||!sessionActive(a.sessionId))throw fail('SIWC_STATE_INVALID');
  a.result='processing';
  if(busy){a.result='error';a.error='SIWC_BUSY';throw fail('SIWC_BUSY',409);}
  busy=true;
  try{
   if(error||!str(code))throw fail('SIWC_CANCELLED');
   const client=a.old?.clientId??clientId;
   if(!clientOk(client)||(clientId&&clientId!==client))throw fail('SIWC_CLIENT_INVALID');
   // Keep the issued registration for a retry even when the one-use code fails.
   const s0=read();if(!s0.profiles.some(x=>x.clientId===client)){
    if(s0.profiles.length>=12)throw fail('SIWC_PROFILE_LIMIT');
    save({...s0,profiles:[...s0.profiles,{clientId:client,subject:null,scopes:[]}]});
   }
   const tokens=await exchange({grant_type:'authorization_code',client_id:client,code,code_verifier:a.verifier,redirect_uri:a.redirect});
   const p=await identity(tokens.id_token,client,a.nonce);
   if(a.old?.subject&&p.sub!==a.old.subject)throw fail('SIWC_ACCOUNT_MISMATCH');
   const s=read(),previous=s.profiles.find(x=>x.clientId===client);
   if(previous?.subject&&previous.subject!==p.sub)throw fail('SIWC_ACCOUNT_MISMATCH');
   if(!sessionActive(a.sessionId))throw fail('SIWC_STATE_INVALID');
   const record={clientId:client,subject:p.sub,email:typeof p.email==='string'?p.email:null,name:typeof p.name==='string'?p.name:null,...tokenFields(tokens),verifiedAt:new Date(now()).toISOString()};
   save({active:client,profiles:[...s.profiles.filter(x=>x.clientId!==client),record]});
   a.result='saved';return status();
  }catch(e){a.result='error';a.error=e.code??'SIWC_ERROR';throw fail(a.error);}finally{busy=false;delete a.verifier;delete a.nonce;}
 }
 function poll({host,state,sessionId}){
  const a=pending.get(state);if(!a||a.host!==host||a.sessionId!==sessionId||a.expires<=now())throw fail('SIWC_STATE_INVALID');
  return {result:a.result,error:a.error??null,...status()};
 }
 async function refresh(){
  if(busy)throw fail('SIWC_BUSY',409);const p=active();if(!p?.refreshToken)throw fail('SIWC_REAUTH_REQUIRED');
  if(p.expiresAt>now()+60000)return p;
  busy=true;try{
   const t=await exchange({grant_type:'refresh_token',client_id:p.clientId,refresh_token:p.refreshToken});
   if(t.id_token){const i=await identity(t.id_token,p.clientId,null);if(i.sub!==p.subject)throw fail('SIWC_ACCOUNT_MISMATCH');}
   const next={...p,...tokenFields(t,p)};
   const s=read();save({...s,profiles:s.profiles.map(x=>x.clientId===p.clientId?next:x)});return next;
  }finally{busy=false;}
 }
 async function models(){
  let p=active();if(!sharing(p))throw fail('SIWC_PLAN_PERMISSION_REQUIRED');
  if(!p.accessToken||p.expiresAt<=now()+60000)p=await refresh();
  if(!sharing(p))throw fail('SIWC_PLAN_PERMISSION_REQUIRED');
  const d=await getJson(RESOURCE+'/models',{headers:{Authorization:'Bearer '+p.accessToken}});
  return {models:(d.models??[]).filter(x=>x.visibility==='list'&&typeof x.slug==='string').map(x=>({slug:x.slug,displayName:String(x.display_name??x.slug)})).slice(0,200),...status()};
 }
 function select(profileId){if(busy)throw fail('SIWC_BUSY',409);const s=read();if(!s.profiles.some(x=>x.clientId===profileId))throw fail('SIWC_PROFILE_UNKNOWN');save({...s,active:profileId});return status();}
 async function signOut(){
  if(busy)throw fail('SIWC_BUSY',409);const p=active();if(!p)return {...status(),revoked:false};
  busy=true;let revoked=false;try{
   if(p.refreshToken){const d=await getJson(ISSUER+'/.well-known/openid-configuration');const u=new URL(d.revocation_endpoint);if(u.origin!==ISSUER||u.protocol!=='https:')throw fail('SIWC_REVOCATION_INVALID');const r=await fetchImpl(u.href,{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({token:p.refreshToken,token_type_hint:'refresh_token',client_id:p.clientId}),redirect:'error',signal:AbortSignal.timeout(15000)});revoked=r.status===200;}
  }catch{}finally{try{const s=read();const next={...p,accessToken:null,refreshToken:null,idToken:null,expiresAt:null,scopes:[]};save({...s,profiles:s.profiles.map(x=>x.clientId===p.clientId?next:x)});}finally{busy=false;}}
  return {...status(),revoked};
 }
 return {begin,complete,poll,status,models,select,signOut};
}
