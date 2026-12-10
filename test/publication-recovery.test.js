import test from 'node:test';
import assert from 'node:assert/strict';
import { decidePublicationRecovery as decide } from '../src/core/publication-recovery.js';
const now=new Date('2026-12-07T20:00:00Z');
const publication={id:'p',channelId:'c',accountId:'a',platform:'facebook',remoteId:'r',state:'remote_scheduled',scheduledFor:'2026-12-07T19:00:00Z'};
const ctx={publication,now,approved:true,consent:true,sourceAvailable:true,adapterVerified:true};
const obs=(status,extra={})=>({source:'official_api',accountId:'a',platform:'facebook',publicationId:'p',trackingId:'r',observedAt:now.toISOString(),status,...extra});
test('only official matching fresh public visibility confirms publication',()=>{
  assert.equal(decide({...ctx,observation:obs('published',{publishedId:'post',visibility:'public'})}).action,'confirm_published');
  for(const o of [obs('published',{publishedId:'post',visibility:'private'}),obs('published',{publishedId:'post',visibility:'public',accountId:'wrong'}),obs('published',{publishedId:'post',visibility:'public',observedAt:'2026-12-07T18:00:00Z'})])assert.equal(decide({...ctx,observation:o}).action,'reconcile');
});
test('uncertain or processing remote response cannot cause duplicate retries',()=>{
  for(const o of [null,obs('processing'),obs('failed',{reason:'timeout'}),obs('absent',{reason:'timeout'})])assert.equal(decide({...ctx,observation:o}).action,'reconcile');
  const absent=obs('absent',{reason:'timeout',safeToRetry:true});
  assert.equal(decide({...ctx,observation:absent}).action,'retry_authorized');
  assert.equal(decide({...ctx,observation:absent,sourceAvailable:false}).reason,'ORIGINAL_REQUIRED');
  assert.equal(decide({...ctx,observation:absent,paused:true}).action,'paused');
  assert.equal(decide({...ctx,observation:absent,consent:false}).action,'notify_owner');
});
test('copyright never bypassed, recovery bounded to 24h and zero storage default',()=>{
  assert.equal(decide({...ctx,observation:obs('failed',{reason:'copyright'})}).reason,'copyright');
  assert.equal(decide({...ctx,now:new Date('2026-12-08T19:00:00Z')}).reason,'UNCONFIRMED_AFTER_24H');
  const o=obs('absent',{safeToRetry:true,reason:'rate_limited',retryAfter:'2026-12-07T20:10:00Z'});
  assert.equal(decide({...ctx,observation:o}).retainMedia,false);
  assert.equal(decide({...ctx,observation:o}).nextCheckAt,'2026-12-07T20:10:00.000Z');
  assert.equal(decide({...ctx,observation:o,temporaryRetentionAuthorized:true}).retentionExpiresAt,'2026-12-08T19:00:00.000Z');
  assert.equal(decide({...ctx,adapterVerified:false}).action,'blocked');
});
