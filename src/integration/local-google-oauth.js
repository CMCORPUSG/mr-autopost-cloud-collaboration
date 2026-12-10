// Official Google authorization-code and refresh flow; scopes are provider-reported.
import {randomBytes,createHash} from 'node:crypto';
import {verifyLocalAccount} from './local-account-check.js';
const scope='https://www.googleapis.com/auth/youtube.readonly';
export const GOOGLE_YOUTUBE_SCOPES=Object.freeze([scope,'https://www.googleapis.com/auth/youtube.upload','https://www.googleapis.com/auth/youtube.force-ssl','https://www.googleapis.com/auth/yt-analytics.readonly']);
export const GOOGLE_REFRESH_MARGIN_MS=300_000;
const grantedScopes=(value,fallback)=>typeof value==='string'?[...new Set(value.split(/\s+/).filter(Boolean))]:fallback;
const fail=code=>Object.assign(new Error(code),{code,status:400});
const validClient=(id,secret)=>typeof id==='string'&&/^[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/.test(id)&&id.length<300&&typeof secret==='string'&&/^[A-Za-z0-9_-]{8,300}$/.test(secret);
const redirectFor=host=>{if(!/^127\.0\.0\.1:\d{1,5}$/.test(host))throw fail('OAUTH_LOCAL_ONLY');return 'http://'+host+'/api/v1/local/oauth/youtube/callback';};
async function tokenRequest(fields,fetchImpl){
 let r;try{r=await fetchImpl('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams(fields),redirect:'error',signal:AbortSignal.timeout(20000)});}catch{throw fail('OAUTH_PROVIDER_UNAVAILABLE');}
 let body;try{body=await r.json();}catch{throw fail('OAUTH_RESPONSE_INVALID');}
 if(!r.ok)throw fail(body?.error==='invalid_grant'?'OAUTH_REAUTH_REQUIRED':r.status===429?'API_QUOTA_OR_RATE_LIMIT':r.status>=500?'OAUTH_PROVIDER_UNAVAILABLE':body?.error==='invalid_client'?'OAUTH_REAUTH_REQUIRED':'OAUTH_TOKEN_REJECTED');
 if(typeof body.access_token!=='string'||body.access_token.length<12||body.access_token.length>8192||!Number.isFinite(body.expires_in)||body.expires_in<=0)throw fail('OAUTH_RESPONSE_INVALID');
 if(body.scope&&!String(body.scope).split(/\s+/).includes(scope))throw fail('OAUTH_SCOPE_MISSING');
 return body;
}
export async function refreshGoogleAccount(row,fetchImpl=globalThis.fetch,now=Date.now){
 const o=row.oauth;if(!o||!validClient(o.clientId,o.clientSecret)||!o.refreshToken)throw fail('OAUTH_REAUTH_REQUIRED');
 const data=await tokenRequest({client_id:o.clientId,client_secret:o.clientSecret,refresh_token:o.refreshToken,grant_type:'refresh_token'},fetchImpl);
 return {...row,token:data.access_token,oauth:{...o,refreshToken:data.refresh_token??o.refreshToken,scopes:grantedScopes(data.scope,o.scopes??[scope]),lastRefreshAt:now(),expiresAt:now()+data.expires_in*1000}};
}
export function createGoogleLocalOAuth({vault,fetchImpl=globalThis.fetch,now=Date.now,sessionActive=()=>true}={}){
 const pending=new Map(),busy=new Set();
 return {
 begin({channelId,clientId,clientSecret,host,sessionId,allowedChannels}){
  const saved=vault?.get?.('social:'+channelId+':youtube')?.oauth;
  clientId=clientId||saved?.clientId;clientSecret=clientSecret||saved?.clientSecret;
  if(!vault||!allowedChannels.includes(channelId)||!validClient(clientId,clientSecret)||!sessionActive(sessionId))throw fail('OAUTH_CONFIGURATION_INVALID');
  for(const [key,p] of pending)if(p.expires<=now()||!sessionActive(p.sessionId)||p.channelId===channelId)pending.delete(key);
  if(pending.size>=20||busy.has(channelId))throw fail('OAUTH_BUSY');
  const state=randomBytes(32).toString('base64url'),verifier=randomBytes(48).toString('base64url'),redirectUri=redirectFor(host);
  pending.set(state,{channelId,clientId,clientSecret,host,sessionId,verifier,redirectUri,expires:now()+600000});
  const params=new URLSearchParams({client_id:clientId,redirect_uri:redirectUri,response_type:'code',scope:GOOGLE_YOUTUBE_SCOPES.join(' '),access_type:'offline',include_granted_scopes:'true',prompt:'consent',state,code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256'});
  return {url:'https://accounts.google.com/o/oauth2/v2/auth?'+params,redirectUri};
 },
 async complete({state,code,error,host}){
  const p=pending.get(state);
  if(!p||p.host!==host||p.expires<=now()||!sessionActive(p.sessionId)||busy.has(p.channelId))throw fail('OAUTH_STATE_INVALID');
  pending.delete(state);if(error||typeof code!=='string'||!code||code.length>8192)throw fail('OAUTH_CANCELLED');
  busy.add(p.channelId);
  try{
   const data=await tokenRequest({client_id:p.clientId,client_secret:p.clientSecret,code,code_verifier:p.verifier,redirect_uri:p.redirectUri,grant_type:'authorization_code'},fetchImpl);
   if(typeof data.refresh_token!=='string'||!data.refresh_token)throw fail('OAUTH_REFRESH_MISSING');
   const result=await verifyLocalAccount({platform:'youtube',token:data.access_token},fetchImpl);
   if(!result.verified)throw fail('NO_ACCOUNTS');
   vault.set('social:'+p.channelId+':youtube',{platform:'youtube',token:data.access_token,version:'v27.0',accounts:result.accounts,verifiedAt:result.verifiedAt,oauth:{clientId:p.clientId,clientSecret:p.clientSecret,refreshToken:data.refresh_token,scopes:grantedScopes(data.scope,[scope]),expiresAt:now()+data.expires_in*1000}});
   return {channelId:p.channelId,accounts:result.accounts};
  }finally{busy.delete(p.channelId);}
 }
 };
}
