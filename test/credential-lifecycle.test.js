// Deterministic unit tests only. Real provider acceptance is a separate operator-side probe.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createGoogleLocalOAuth, refreshGoogleAccount, GOOGLE_YOUTUBE_SCOPES, GOOGLE_REFRESH_MARGIN_MS} from '../src/integration/local-google-oauth.js';
import {createConnectionMonitor} from '../src/integration/connection-monitor.js';
const row=()=>({platform:'youtube',token:'unit-old-access-token',accounts:[{id:'unit-id',name:'Unit'}],oauth:{clientId:'unit.apps.googleusercontent.com',clientSecret:'unit-secret-123',refreshToken:'unit-refresh',expiresAt:1_000_000+GOOGLE_REFRESH_MARGIN_MS,scopes:[GOOGLE_YOUTUBE_SCOPES[0]]}});
test('offline consent asks for the three scopes and reuses saved client credentials',()=>{
 const h=createGoogleLocalOAuth({vault:{get:()=>row()},now:()=>1_000_000});
 const u=new URL(h.begin({channelId:'demo',host:'127.0.0.1:4173',sessionId:'unit',allowedChannels:['demo']}).url);
 assert.equal(u.searchParams.get('access_type'),'offline');
 assert.equal(u.searchParams.get('include_granted_scopes'),'true');
 assert.deepEqual(u.searchParams.get('scope').split(' '),GOOGLE_YOUTUBE_SCOPES);
 assert.ok(!u.href.includes('unit-secret'));
});
test('unit: rotation persists scope from response and no expiry is invented',async()=>{
 const r=await refreshGoogleAccount(row(),async()=>({ok:true,json:async()=>({access_token:'unit-new-access-token',refresh_token:'unit-rotated',expires_in:3600,scope:GOOGLE_YOUTUBE_SCOPES.join(' ')})}),()=>1_000_000);
 assert.equal(r.oauth.refreshToken,'unit-rotated');
 assert.deepEqual(r.oauth.scopes,GOOGLE_YOUTUBE_SCOPES);
 assert.equal(r.oauth.expiresAt,4_600_000);
});
test('unit: dedicated sweep refreshes at the five-minute boundary and keeps connection ON',async()=>{
 const store=new Map([['social:demo:youtube',row()]]);
 const vault={get:k=>store.get(k)??null,set:(k,v)=>store.set(k,v),remove:k=>store.delete(k)};
 let t=999_999,calls=0;
 const monitor=createConnectionMonitor({vault,officialMode:true,now:()=>t,fetchImpl:async url=>{
  if(url==='https://oauth2.googleapis.com/token'){calls++;return {ok:true,json:async()=>({access_token:'unit-new-access-token',expires_in:3600,scope:GOOGLE_YOUTUBE_SCOPES[0]})};}
  return {ok:true,json:async()=>({items:[{id:'unit-id',snippet:{title:'Unit'}}]})};
 }});
 await monitor.sweepDueRefreshes();assert.equal(calls,0);
 t=1_000_000;await monitor.sweepDueRefreshes();assert.equal(calls,1);
 const s=monitor.getOverview('demo').connections.find(c=>c.provider==='youtube');
 assert.equal(s.state,'CONNECTED');assert.equal(s.power,'ON');assert.equal(s.remainingMs,3_600_000);
 assert.deepEqual(s.permissionsMissing,GOOGLE_YOUTUBE_SCOPES.slice(1).reverse());
 await monitor.sweepDueRefreshes();assert.equal(calls,1);monitor.stop();
});
