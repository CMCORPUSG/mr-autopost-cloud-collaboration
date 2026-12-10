import test from 'node:test';
import assert from 'node:assert/strict';
import {evaluateWorkflowReadiness} from '../src/integration/workflow-readiness.js';
const now=Date.parse('2026-12-08T09:00:00Z');
const overview={officialMode:true,persistentVault:true,channelId:'real-brand',connections:[{provider:'youtube',saved:true,power:'ON',state:'CONNECTED',capabilities:{read:'available',publish:'unavailable'},accountId:'yt',accounts:[{id:'yt'}],lastSuccessAt:new Date(now).toISOString()}]};
const on={status:'ON',installed:true,authenticated:true,verified:true};
test('Local agent readiness does not require legacy paid API records',()=>{
 const result=evaluateWorkflowReadiness(overview,{now,localAgents:{agents:{gemini:on,gpt:on,claude:on,muse:{...on,executionMode:'assisted_web'}}}});
 assert.equal(result.ready,true);assert.equal(result.social.find(x=>x.provider==='youtube').publishReady,false);
 assert.equal(result.ai.find(x=>x.provider==='muse').reason,'user_confirmed_assisted');
});
test('Resilient readiness continues when Gemini is unavailable if other verified AIs exist, and blocks when 0 valid AIs remain',()=>{
 for(const gemini of [{...on,status:'OFF'},{...on,sessionExpired:true},{...on,quota:{exhausted:true}}]){
  const resilient=evaluateWorkflowReadiness(overview,{now,localAgents:{agents:{gemini,gpt:on,claude:on}}});
  assert.equal(resilient.ready,true);
  const onlyBad=evaluateWorkflowReadiness(overview,{now,localAgents:{agents:{gemini}}});
  assert.equal(onlyBad.ready,false);
 }
});
test('A missing destination remains blocked',()=>{
 assert.equal(evaluateWorkflowReadiness(overview,{now,networks:['instagram'],localAgents:{agents:{gemini:on}}}).ready,false);
});
