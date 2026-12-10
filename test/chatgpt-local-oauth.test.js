import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign,createHash} from 'node:crypto';
import {createChatGptLocalOAuth} from '../src/integration/chatgpt-local-oauth.js';
const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const jwk={...publicKey.export({format:'jwk'}),kid:'test-key',alg:'RS256',use:'sig'};
const enc=o=>Buffer.from(JSON.stringify(o)).toString('base64url');
const token=(claims)=>{const b=enc({alg:'RS256',kid:'test-key'})+'.'+enc(claims);return b+'.'+sign('RSA-SHA256',Buffer.from(b),privateKey).toString('base64url');};
test('ChatGPT local OAuth: PKCE, verified identity, persistence, scope and no exposed tokens',async()=>{
 const map=new Map(),vault={get:k=>structuredClone(map.get(k)??null),set:(k,v)=>map.set(k,structuredClone(v))};
 const host='127.0.0.1:4173',sessionId='session',clientId='oaiapp_test';
 let nonce,challenge,hostId,scope='openid profile email offline_access resource.invoke chatgpt.tokens.use.direct',subject='u1',clock=Date.now(),exchangeCount=0;
 const fetchImpl=async(url,opts)=>{
  if(url.endsWith('/.well-known/jwks.json'))return {ok:true,json:async()=>({keys:[jwk]})};
  if(url.endsWith('/oauth/token')){
   exchangeCount++;assert.equal(opts.body.get('client_id'),clientId);
   if(opts.body.get('grant_type')==='authorization_code'){
    assert.equal(opts.body.get('redirect_uri'),'http://'+host+'/auth/callback');
    assert.equal(createHash('sha256').update(opts.body.get('code_verifier')).digest('base64url'),challenge);
   }
   return {ok:true,json:async()=>({access_token:'secret-access',refresh_token:'secret-refresh',token_type:'Bearer',expires_in:3600,scope,id_token:token({iss:'https://auth.openai.com',aud:clientId,sub:subject,nonce,iat:Math.floor(clock/1000),exp:Math.floor(clock/1000)+3600,email:'example@example.invalid'})})};
  }
  if(url==='https://api.openai.com/v1/models'){assert.equal(opts.headers.Authorization,'Bearer secret-access');return {ok:true,json:async()=>({models:[{visibility:'list',slug:'gpt-test',display_name:'GPT Test'}]})};}
  throw Error('Unexpected endpoint '+url);
 };
 let svc=createChatGptLocalOAuth({vault,fetchImpl,sessionActive:id=>id===sessionId,now:()=>clock});
 const begin=(profileId=null)=>{const r=svc.begin({host,sessionId,profileId});const q=new URL(r.url).searchParams;nonce=q.get('nonce');challenge=q.get('code_challenge');assert.equal(q.get('ext_agent_host_id'),hostId??q.get('ext_agent_host_id'));hostId=q.get('ext_agent_host_id');return r;};
 const a=begin();assert.equal(new URL(a.url).searchParams.get('client_id'),'dynamic_agent_client');
 await assert.rejects(()=>svc.complete({host,state:'bad',code:'code',clientId}),{code:'SIWC_STATE_INVALID'});
 const result=await svc.complete({host,state:a.state,code:'code',clientId});
 assert.equal(result.profiles[0].sharing,true);assert.equal(result.profiles[0].connected,true);assert.ok(!JSON.stringify(result).includes('secret-'));
 assert.equal(svc.poll({host,state:a.state,sessionId}).result,'saved');
 await assert.rejects(()=>svc.complete({host,state:a.state,code:'again',clientId}),{code:'SIWC_STATE_INVALID'});
 svc=createChatGptLocalOAuth({vault,fetchImpl,sessionActive:id=>id===sessionId,now:()=>clock});
 assert.equal(svc.status().active,clientId);assert.equal((await svc.models()).models[0].slug,'gpt-test');
 const b=begin(clientId);assert.equal(new URL(b.url).searchParams.get('client_id'),clientId);
 subject='different';await assert.rejects(()=>svc.complete({host,state:b.state,code:'new'}),{code:'SIWC_ACCOUNT_MISMATCH'});
 assert.equal(svc.status().active,clientId);subject='u1';
 const c=begin(clientId);scope='openid profile email';await svc.complete({host,state:c.state,code:'new'});
 assert.equal(svc.status().profiles[0].sharing,false);await assert.rejects(()=>svc.models(),{code:'SIWC_PLAN_PERMISSION_REQUIRED'});
 const d=begin(clientId);await assert.rejects(()=>svc.complete({host,state:d.state,error:'access_denied'}),{code:'SIWC_CANCELLED'});
 assert.equal(exchangeCount,3);
});
