// Official preparation gate. Read permission never implies write permission.
export const SOCIAL=['facebook','instagram','youtube','tiktok'];
export const AI=['gemini','gpt','claude','muse'];
export function evaluateWorkflowReadiness(overview,{networks=[],now=Date.now(),localAgents=null}={}){
 const items=overview?.connections??[];
 const verified=c=>{
  const last=Date.parse(c?.lastSuccessAt??'');
  return Boolean(overview?.officialMode&&overview?.persistentVault&&c?.saved&&c.power==='ON'&&['CONNECTED','EXPIRING','INSUFFICIENT_PERMISSIONS'].includes(c.state)&&!c.pendingExternalApproval&&!c.lastError&&!c.monitoringSuspended&&c.capabilities?.read==='available'&&Number.isFinite(last)&&last<=now+5000&&now-last<=35*60000&&(!c.expiresAt||Date.parse(c.expiresAt)>now));
 };
 const social=SOCIAL.map(provider=>{const c=items.find(x=>x.provider===provider);const ready=!!(verified(c)&&c.accountId&&c.accounts?.length);return {provider,ready,publishReady:ready&&c.capabilities?.publish==='available',reason:ready?'verified':c?.pendingExternalApproval?'pending_approval':c?.lastError?.code??(c?.saved&&c?.power==='ON'?'verification_required':c?.state??'NOT_CONFIGURED')};});
 const ai=AI.map(provider=>{
  if(localAgents){
   const a=localAgents.agents?.[provider];
   const mcpPersistentReady=Boolean(provider==='muse'&&a?.mcpPersistentReady);
   const expired=!mcpPersistentReady&&Boolean(a?.sessionExpired===true||(a?.sessionExpiresAt&&Date.parse(a.sessionExpiresAt)<=now));
   const verifiedOrMcp=Boolean(a?.verified||mcpPersistentReady);
   const ready=Boolean(overview?.officialMode&&overview?.persistentVault&&a?.status==='ON'&&a?.installed&&a?.authenticated&&verifiedOrMcp&&!expired&&!a?.quota?.exhausted);
   return {provider,ready,mcpPersistentReady,executionMode:a?.executionMode??'cli_local',reason:ready?(mcpPersistentReady?'mcp_persistent_ready':provider==='muse'&&a?.executionMode==='assisted_web'?'user_confirmed_assisted':'verified_local'):expired?'session_expired':a?.status??'NOT_CONFIGURED'};
  }
  const c=items.find(x=>x.provider===provider);const ready=!!(verified(c)&&c.testedModel&&c.models?.includes(c.testedModel));return {provider,ready,reason:ready?'verified':c?.pendingExternalApproval?'pending_approval':c?.state??'NOT_CONFIGURED'};});
 const missing=[...new Set(networks)].filter(n=>!social.some(s=>s.provider===n&&s.ready));
 const anyAiReady=ai.some(x=>x.ready);
 const geminiReady=ai.some(x=>x.provider==='gemini'&&x.ready);
 return {channelId:overview?.channelId??null,ready:social.some(s=>s.ready)&&anyAiReady&&missing.length===0,preferredCoordinator:'gemini',degradedMode:Boolean(anyAiReady&&!geminiReady),social,ai,missing};
}

// Refresh only existing, explicitly bound Zernio accounts before the 35-minute
// preparation gate expires. Concurrent polls share one request; failures back off.
export function createZernioReadinessRefresh({publisher,getBrand,now=Date.now,refreshAfterMs=25*60000,retryAfterMs=60000}={}){
 let pending=null,lastAttempt=-Infinity;
 return async function refresh(channelId){
  if(!publisher)return;
  const status=publisher.getPublicStatus();
  const brand=getBrand(channelId);
  const bound=brand?.accounts?.some(a=>a.isSelectedDestination===true && ['instagram','tiktok'].includes(a.platform) &&
   a.credentialRef===`zernio:${a.platform}:${a.remoteId}` &&
   status?.accounts?.some(z=>z.platform===a.platform&&String(z.id)===String(a.remoteId)&&z.isActive!==false));
  if(!status?.connected||!bound)return;
  if(pending)return pending;
  const last=Date.parse(status.verifiedAt??'');
  if(Number.isFinite(last)&&last<=now()+5000&&now()-last<refreshAfterMs)return;
  if(now()-lastAttempt<retryAfterMs)return;
  lastAttempt=now();
  pending=Promise.resolve().then(()=>publisher.refreshStatus()).catch(()=>null).finally(()=>{pending=null;});
  return pending;
 };
}

 // Keep native selected social grants fresh as well as Zernio. Never renew
 // revoked, suspended or rate-limited grants or switch accounts implicitly.
export function createNativeReadinessRefresh({getOverview,verify,now=Date.now,refreshAfterMs=25*60000,retryAfterMs=60000}={}){
 const pending=new Map(),attempts=new Map();
 return async function refresh(channelId){
  const overview=getOverview(channelId);
  if(!overview?.officialMode||!overview?.persistentVault)return;
  const work=[];
  for(const c of overview.connections??[]){
   if(!SOCIAL.includes(c.provider)||!c.saved||!c.accountId||!c.credentialRef||!c.storageChannelId||c.credentialRef.startsWith('zernio:')||c.pendingExternalApproval||c.monitoringSuspended||c.lastError||c.capabilities?.read!=='available'||!['CONNECTED','EXPIRING','INSUFFICIENT_PERMISSIONS'].includes(c.state))continue;
   if(c.expiresAt&&Date.parse(c.expiresAt)<=now()&&c.provider!=='youtube')continue;
   if(c.retryAfterAt&&Date.parse(c.retryAfterAt)>now())continue;
   const key=c.credentialRef;
   if(pending.has(key)){work.push(pending.get(key));continue;}
   const last=Date.parse(c.lastSuccessAt??'');
   if(Number.isFinite(last)&&last<=now()+5000&&now()-last<refreshAfterMs)continue;
   if(now()-(attempts.get(key)??-Infinity)<retryAfterMs)continue;
   attempts.set(key,now());
   const job=Promise.resolve().then(()=>verify({action:'verify',channelId:c.storageChannelId,provider:c.provider,credentialRef:key})).catch(()=>null).finally(()=>pending.delete(key));
   pending.set(key,job);work.push(job);
  }
  await Promise.all(work);
 };
}
