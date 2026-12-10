import test from 'node:test';import assert from 'node:assert/strict';import {evaluateWorkflowReadiness,createZernioReadinessRefresh,createNativeReadinessRefresh} from '../src/integration/workflow-readiness.js';
const now=Date.parse('2026-12-07T15:00:00Z');
const base={saved:true,state:'CONNECTED',power:'ON',lastSuccessAt:new Date(now).toISOString(),capabilities:{read:'available'}};
const social={...base,provider:'facebook',accountId:'page',accounts:[{id:'page'}]};
const ai={...base,provider:'gpt',testedModel:'model',models:['model']};
const overview={officialMode:true,persistentVault:true,channelId:'demo',connections:[social,ai]};
test('requires official mode, saved social and tested AI',()=>{assert.equal(evaluateWorkflowReadiness(overview,{now}).ready,true);assert.equal(evaluateWorkflowReadiness({...overview,officialMode:false},{now}).ready,false);assert.equal(evaluateWorkflowReadiness({...overview,connections:[social]},{now}).ready,false);assert.equal(evaluateWorkflowReadiness({...overview,connections:[social,{...ai,testedModel:null}]},{now}).ready,false);});
test('selected missing provider, expired or revoked credential blocks',()=>{assert.equal(evaluateWorkflowReadiness(overview,{now,networks:['youtube']}).ready,false);assert.equal(evaluateWorkflowReadiness({...overview,connections:[{...social,expiresAt:new Date(now-1).toISOString()},ai]},{now}).ready,false);assert.equal(evaluateWorkflowReadiness({...overview,connections:[{...social,lastError:{code:'TOKEN_EXPIRED'}},ai]},{now}).ready,false);});
test('read-only readiness does not imply publishing',()=>assert.equal(evaluateWorkflowReadiness(overview,{now}).social[0].publishReady,false));

test('expired Zernio verification refreshes the bound account once; concurrent requests coalesce',async()=>{
 let calls=0;let verifiedAt=new Date(now-8*3600000).toISOString();
 const publisher={getPublicStatus:()=>({connected:true,verifiedAt,accounts:[{id:'ig',platform:'instagram',isActive:true}]}),refreshStatus:async()=>{calls++;verifiedAt=new Date(now).toISOString();}};
 const getBrand=id=>({accounts:id==='own'?[{platform:'instagram',remoteId:'ig',credentialRef:'zernio:instagram:ig',isSelectedDestination:true}]:[]});
 const refresh=createZernioReadinessRefresh({publisher,getBrand,now:()=>now});
 await refresh('other');assert.equal(calls,0);
 await Promise.all([refresh('own'),refresh('own')]);assert.equal(calls,1);
 await refresh('own');assert.equal(calls,1);
});
test('stale connection remains blocked until the provider verifies it',()=>{
 const stale={...social,lastSuccessAt:new Date(now-36*60000).toISOString()};
 const r=evaluateWorkflowReadiness({...overview,connections:[stale,ai]},{now});assert.equal(r.social[0].ready,false);assert.equal(r.social[0].reason,'verification_required');
});

test('native readiness refreshes stale selected Facebook and YouTube, not Zernio or suspended accounts',async()=>{
 const stale=new Date(now-40*60000).toISOString();
 const make=(provider,extra={})=>({...base,provider,accountId:provider,accounts:[{id:provider}],storageChannelId:'brand',credentialRef:'social:brand:'+provider,lastSuccessAt:stale,...extra});
 const connections=[make('facebook'),make('youtube'),make('instagram',{credentialRef:'zernio:instagram:ig'}),make('tiktok',{monitoringSuspended:true})];
 const calls=[];
 const refresh=createNativeReadinessRefresh({getOverview:()=>({...overview,connections}),verify:async args=>{calls.push(args.provider);},now:()=>now});
 await Promise.all([refresh('brand'),refresh('brand')]);assert.deepEqual(calls.sort(),['facebook','youtube']);
 await refresh('brand');assert.equal(calls.length,2);
});
