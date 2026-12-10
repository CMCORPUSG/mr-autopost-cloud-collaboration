// Explicit local AI verification. Credentials stay in the server-side session only.
import {createCipheriv,createDecipheriv,createHash,randomBytes} from 'node:crypto';
import {createOfficialProviderAdapter} from '../ai/providers.js';
import {transcribe,transcribers,wavSeconds} from '../ai/transcription.js';
import {usdFor,PRICING_AS_OF} from '../ai/model-capabilities.js';
import {rankProviders} from '../ai/provider-selector.js';
const endpoints={
 gemini:{url:'https://generativelanguage.googleapis.com/v1beta/models',headers:key=>({'x-goog-api-key':key}),models:d=>(d.models??[]).filter(m=>m.supportedGenerationMethods?.includes('generateContent')).map(m=>m.name?.replace(/^models\//,''))},
 gpt:{url:'https://api.openai.com/v1/models',headers:key=>({Authorization:'Bearer '+key}),models:d=>(d.data??[]).map(m=>m.id)},
 claude:{url:'https://api.anthropic.com/v1/models',headers:key=>({'x-api-key':key,'anthropic-version':'2023-06-01'}),models:d=>(d.data??[]).map(m=>m.id)}
};
const fail=(code,status=400)=>Object.assign(new Error(code),{code,status});
const networks=new Set(['facebook','instagram','tiktok','youtube']);
// Campos editoriales adicionales: opcionales (un proveedor que no los entregue no se inventa), pero acotados y tipados.
const TEXT_FIELDS={hook:200,cta:200,strategy:400,justification:400,category:60},LIST_FIELDS={keywords:12,seoTags:15};
const extras=x=>{const out={};for(const [k,max] of Object.entries(TEXT_FIELDS))if(typeof x[k]==='string'&&x[k].trim())out[k]=x[k].trim().slice(0,max);for(const [k,max] of Object.entries(LIST_FIELDS))if(Array.isArray(x[k])){const list=[...new Set(x[k].filter(v=>typeof v==='string'&&v.trim()&&v.trim().length<=60).map(v=>v.trim()))].slice(0,max);if(list.length)out[k]=list;}return out;};
function validateCopies(raw,requested){if(!Array.isArray(raw)||raw.length!==requested.length)return null;const seen=new Set();const out=[];for(const x of raw){if(!x||!requested.includes(x.network)||seen.has(x.network)||typeof x.title!=='string'||!x.title.trim()||x.title.length>100||typeof x.description!=='string'||!x.description.trim()||x.description.length>2200||!Array.isArray(x.hashtags)||x.hashtags.length>15||x.hashtags.some(h=>typeof h!=='string'||!/^#[\p{L}\p{N}_]{1,60}$/u.test(h)))return null;seen.add(x.network);out.push({network:x.network,title:x.title,description:x.description,hashtags:x.hashtags,...extras(x)});}return out;}
export function createLocalAiSession({fetchImpl=globalThis.fetch,vault=null}={}){
 const records=new Map(),master=randomBytes(32),editorialCache=new Map(),providerStats=new Map(),transcripts=new Map();let busy=false;
 // Consumo por lote persistido (sin medios ni textos) para que el presupuesto sobreviva a un reinicio.
 const savedBudget=vault?.get('ai-budget')??{};
 const ledgers=new Map(Object.entries(savedBudget.batches??{}));
 const totals={calls:savedBudget.totals?.calls??0,estimatedUsd:savedBudget.totals?.estimatedUsd??0};
 let defaultMaxUsd=savedBudget.defaultMaxUsd??0.5;
 const saveBudget=()=>{if(vault)vault.set('ai-budget',{defaultMaxUsd,totals,batches:Object.fromEntries([...ledgers].slice(-50))});};
 const ledgerFor=(channel,batchId)=>{const key=channel+'|'+(batchId??'sin-lote');let l=ledgers.get(key);if(!l){l={calls:0,tokens:0,estimatedUsd:0,audioSeconds:0,images:0,halted:false};if(batchId){if(ledgers.size>=50)ledgers.delete(ledgers.keys().next().value);ledgers.set(key,l);}}return l;};
 const charge=(ledger,usd)=>{ledger.estimatedUsd=Number((ledger.estimatedUsd+usd).toFixed(6));totals.estimatedUsd=Number((totals.estimatedUsd+usd).toFixed(6));};
 const publicLedger=l=>({calls:l.calls,tokens:l.tokens,images:l.images,audioSeconds:l.audioSeconds,estimatedUsd:l.estimatedUsd,halted:l.halted});
 const checkBudget=(batchId,budget)=>{if(batchId!==undefined&&!/^[A-Za-z0-9_-]{8,80}$/.test(batchId))throw fail('INVALID_AI_BATCH');if(budget!==undefined&&(!Number.isInteger(budget.maxCalls)||budget.maxCalls<1||budget.maxCalls>200||!Number.isFinite(budget.maxUsd)||budget.maxUsd<0||budget.maxUsd>500))throw fail('INVALID_AI_BUDGET');};
 const summary=()=>[...records].map(([provider,r])=>({provider,models:r.models,verifiedAt:r.verifiedAt,status:'key_verified',testedModel:r.testedModel??null}));
 const seal=key=>{const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',master,iv);return {iv,data:Buffer.concat([c.update(key,'utf8'),c.final()]),authTag:c.getAuthTag()};};
 const unseal=r=>{const d=createDecipheriv('aes-256-gcm',master,r.iv);d.setAuthTag(r.authTag);return Buffer.concat([d.update(r.data),d.final()]).toString('utf8');};
 for(const [p,r] of Object.entries(vault?.get('ai')??{})){if(Object.hasOwn(endpoints,p))records.set(p,{...seal(r.key),models:r.models,verifiedAt:r.verifiedAt,testedModel:r.testedModel});}
 const persist=()=>{if(vault)vault.set('ai',Object.fromEntries([...records].map(([p,r])=>[p,{key:unseal(r),models:r.models,verifiedAt:r.verifiedAt,testedModel:r.testedModel??null}])));};
 const remove=p=>{records.delete(p);persist();};
 return async function handle(body={}){
  const {action,provider,key,model,confirmed}=body;
  if(action==='status')return {connections:summary(),inference:false,persistent:!!vault,budget:{defaultMaxUsd,totals,pricingAsOf:PRICING_AS_OF,note:'Estimación con precios de referencia; no es la factura del proveedor.'},transcription:transcribers(records).map(x=>({provider:x.provider,model:x.model}))};
  if(action==='transcribe'){
   if(busy)throw fail('AI_BUSY',409);
   const {audio,batchId,budget}=body;const channel=typeof body.channelId==='string'?body.channelId:'';
   checkBudget(batchId,budget);if(budget)defaultMaxUsd=budget.maxUsd;
   if(confirmed!==true||typeof audio!=='string'||audio.length<64||audio.length>13500000||!/^[A-Za-z0-9+/]+={0,2}$/.test(audio))throw fail('INVALID_AI_BATCH');
   const bytes=Buffer.from(audio.slice(0,64),'base64');if(bytes.toString('ascii',0,4)!=='RIFF'||bytes.toString('ascii',8,12)!=='WAVE')throw fail('INVALID_AI_BATCH');
   const ledger=ledgerFor(channel,batchId),seconds=wavSeconds(Math.floor(audio.length*3/4));
   const cacheKey=createHash('sha256').update(channel+'\n'+audio).digest('hex');
   const done=value=>({status:'ready',...value,ledger:publicLedger(ledger)});
   const stop=code=>({status:'needs_review',code,ledger:publicLedger(ledger)});
   if(transcripts.has(cacheKey))return done({...transcripts.get(cacheKey),cached:true});
   if(ledger.halted)return stop('PREVIOUS_INFERENCE_UNCERTAIN');
   const options=transcribers(records);if(!options.length)return stop('NO_AUDIO_PROVIDER');
   const pick=options[0],usd=pick.usd(seconds);
   if(budget&&(ledger.calls>=budget.maxCalls||ledger.estimatedUsd+usd>budget.maxUsd))return stop('BUDGET_EXHAUSTED');
   busy=true;ledger.calls++;totals.calls++;ledger.audioSeconds+=Math.round(seconds);charge(ledger,usd);saveBudget(); // se registra antes de llamar
   try{
    const text=(await transcribe({provider:pick.provider,model:pick.model,key:unseal(records.get(pick.provider)),audio,fetchImpl})).slice(0,6000);
    const value={text,provider:pick.provider,model:pick.model,seconds:Math.round(seconds)};
    if(transcripts.size>=100)transcripts.delete(transcripts.keys().next().value);transcripts.set(cacheKey,value);
    return done(value);
   }catch(e){
    if(e.code==='PROVIDER_AUTH_FAILED')remove(pick.provider);
    if(!e.code){ledger.halted=true;saveBudget();return stop('INFERENCE_UNCERTAIN');}
    return stop(e.code);
   }finally{busy=false;}
  }
  if(action==='prepare'){
   if(busy)throw fail('AI_BUSY',409);
   const {pieces,maxCalls,regenerate,batchId,budget}=body;const channel=typeof body.channelId==='string'?body.channelId:'';
   if(confirmed!==true||!Array.isArray(pieces)||pieces.length<1||pieces.length>20||!Number.isInteger(maxCalls)||maxCalls<pieces.length||maxCalls>pieces.length*2)throw fail('AI_BATCH_APPROVAL_REQUIRED');
   const ids=new Set();for(const p of pieces){if(!p||typeof p.id!=='string'||!/^(?:\d{1,4}|slides)$/.test(p.id)||ids.has(p.id)||typeof p.source!=='string'||p.source.length>1600||(!p.source.trim()&&!p.images?.length)||(p.images!==undefined&&(!Array.isArray(p.images)||p.images.length>10||p.images.some(i=>!i||!['image/jpeg','image/png'].includes(i.mime)||typeof i.data!=='string'||!i.data.length||i.data.length>400000||!/^[A-Za-z0-9+/]+={0,2}$/.test(i.data))))||!Array.isArray(p.networks)||!p.networks.length||p.networks.length>4||new Set(p.networks).size!==p.networks.length||p.networks.some(n=>!networks.has(n)))throw fail('INVALID_AI_BATCH');ids.add(p.id);}
   const available=['gemini','gpt','claude'].filter(p=>records.get(p)?.testedModel);if(!available.length)throw fail('AI_MODEL_TEST_REQUIRED');
   checkBudget(batchId,budget);if(budget)defaultMaxUsd=budget.maxUsd;
   const ledger=ledgerFor(channel,batchId);
   busy=true;let calls=0;const results=[],unavailable=new Set();let uncertain=ledger.halted;
   try{for(const piece of pieces){const images=piece.images??[];const cacheKey=createHash('sha256').update(JSON.stringify(['v3',channel,available.map(p=>p+':'+records.get(p).testedModel),piece.source,[...piece.networks].sort(),images.map(i=>i.data)])).digest('hex');const cached=regenerate===true?null:editorialCache.get(cacheKey);if(cached){results.push({id:piece.id,status:'ready',provider:cached.provider,model:cached.model,copies:cached.copies,visualFrames:cached.visualFrames,cached:true});continue;}let result={id:piece.id,status:'needs_review',code:'NO_ELIGIBLE_PROVIDER'};let attempts=0;if(!uncertain){const candidates=available.map(p=>({provider:p,model:records.get(p).testedModel}));
   // Con imágenes solo entran modelos con visión comprobada; si no hay ninguno y existe texto, se usa solo el texto y se declara.
   let ranked=rankProviders(candidates,{stats:providerStats,chars:piece.source.length,images:images.length}),sent=images;
   if(!ranked.length&&images.length){if(piece.source.trim()){sent=[];ranked=rankProviders(candidates,{stats:providerStats,chars:piece.source.length});}else result.code='NO_VISION_PROVIDER';}
   for(const {provider:p,estimatedUsd,reason:why,profile} of ranked){if(unavailable.has(p)||calls>=maxCalls||attempts>=2)continue;
   if(budget&&(ledger.calls>=budget.maxCalls||ledger.estimatedUsd+estimatedUsd>budget.maxUsd)){result={id:piece.id,status:'needs_review',code:'BUDGET_EXHAUSTED'};continue;}const r=records.get(p);if(!r?.testedModel)continue;const adapter=createOfficialProviderAdapter({provider:p,connectionId:'local-editorial',resolveSecret:async()=>unseal(r),model:r.testedModel,allowNetwork:true,timeoutMs:images.length?60000:20000,fetchImpl:(url,options)=>fetchImpl(url,{...options,redirect:'error'})});calls++;attempts++;ledger.calls++;totals.calls++;ledger.images+=sent.length;saveBudget();const started=Date.now();const stat=providerStats.get(p)??{ok:0,fail:0,ms:0};providerStats.set(p,stat);
   try{const output=await adapter.execute({taskType:'editorial_copy',redactedBrief:piece.source,copyPlatforms:piece.networks,images:sent,maxOutputTokens:2048});ledger.tokens+=Number(output.tokensUsed)||0;charge(ledger,output.inputTokens||output.outputTokens?usdFor(profile,output.inputTokens??0,output.outputTokens??0):estimatedUsd);const copies=validateCopies(output.copies,piece.networks);if(!copies){stat.fail++;result={id:piece.id,status:'needs_review',code:'INVALID_COPY_RESPONSE'};continue;}stat.ok++;stat.ms+=Date.now()-started;result={id:piece.id,status:'ready',provider:p,model:r.testedModel,copies,visualFrames:sent.length,selection:why};if(editorialCache.size>=200)editorialCache.delete(editorialCache.keys().next().value);editorialCache.set(cacheKey,{provider:p,model:r.testedModel,copies,visualFrames:sent.length});break;}
   catch(e){stat.fail++;charge(ledger,estimatedUsd);if(e.code==='PROVIDER_AUTH_FAILED'){remove(p);unavailable.add(p);}else if(e.code==='QUOTA_EXHAUSTED'||e.code==='PROVIDER_REQUEST_FAILED'){unavailable.add(p);}else if(e.code!=='INVALID_PROVIDER_RESPONSE'){uncertain=true;ledger.halted=true;result={id:piece.id,status:'needs_review',code:'INFERENCE_UNCERTAIN'};break;}result={id:piece.id,status:'needs_review',code:e.code??'AI_FAILED'};}
   }}else result.code='PREVIOUS_INFERENCE_UNCERTAIN';results.push(result);}saveBudget();return {connections:summary(),results,calls,ledger:publicLedger(ledger),inference:calls>0,trendEvidence:'not_verified',publicationConfirmed:false};}finally{busy=false;}
  }
  if(!Object.hasOwn(endpoints,provider))throw fail('PROVIDER_NOT_SUPPORTED');
  if(busy)throw fail('AI_BUSY',409);
  if(action==='disconnect'){remove(provider);return {connections:summary(),inference:false};}
  busy=true;
  try{
   if(action==='connect'){
    if(typeof key!=='string'||key.length<8||key.length>8192||/[\s\x00-\x1f]/.test(key))throw fail('INVALID_AI_KEY');
    const e=endpoints[provider];let response;
    try{response=await fetchImpl(e.url,{headers:e.headers(key),redirect:'error',signal:AbortSignal.timeout(15000)});}catch{throw fail('PROVIDER_UNAVAILABLE',502);}
    if(!response.ok){if(response.status===401||response.status===403)remove(provider);throw fail(response.status===401||response.status===403?'PROVIDER_AUTH_FAILED':response.status===429?'QUOTA_EXHAUSTED':'PROVIDER_REQUEST_FAILED',400);}
    let models;try{models=[...new Set(e.models(await response.json()).filter(x=>typeof x==='string'&&/^[A-Za-z0-9_.:-]{1,160}$/.test(x)))].slice(0,200);}catch{throw fail('PROVIDER_RESPONSE_INVALID');}
    if(!models.length)throw fail('NO_MODELS_AVAILABLE');
    records.set(provider,{...seal(key),models,verifiedAt:new Date().toISOString()});persist();
    return {connections:summary(),inference:false};
   }
   if(action==='test'){
    const r=records.get(provider);
    if(confirmed!==true||!r||!r.models.includes(model))throw fail('AI_TEST_APPROVAL_REQUIRED');
    const adapter=createOfficialProviderAdapter({provider,connectionId:'local-test',resolveSecret:async()=>unseal(r),model,allowNetwork:true,fetchImpl:(url,options)=>fetchImpl(url,{...options,redirect:'error'})});
    try{
     const result=await adapter.execute({taskType:'editorial_copy',redactedBrief:'Prueba técnica: propón un título breve para un video educativo ficticio sobre lectura. No uses datos de clientes.',maxOutputTokens:256});
     r.testedModel=model;persist();
     return {connections:summary(),inference:true,provider,model:result.modelVersion,tokensUsed:result.tokensUsed,summary:String(result.summary??'').slice(0,500)};
    }catch(e){if(e.code==='PROVIDER_AUTH_FAILED')remove(provider);throw fail(['PROVIDER_AUTH_FAILED','QUOTA_EXHAUSTED','INVALID_PROVIDER_RESPONSE','PROVIDER_REQUEST_FAILED','PROVIDER_UPSTREAM_ERROR'].includes(e.code)?e.code:'AI_TEST_FAILED',400);}
   }
   throw fail('INVALID_AI_ACTION');
  }finally{busy=false;}
 };
}
