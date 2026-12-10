import test from 'node:test';import assert from 'node:assert/strict';
import {readYoutubeScheduleContext} from '../src/integration/youtube-schedule-context.js';
const now=Date.parse('2026-12-07T15:00:00Z');
const scope='https://www.googleapis.com/auth/yt-analytics.readonly';
test('no configured token means no network',async()=>{let calls=0;const s=await readYoutubeScheduleContext({fetchImpl:async()=>{calls++;}});assert.equal(calls,0);assert.equal(s.analytics.status,'unavailable');});
test('unit fixture: reads actual endpoint shapes, keeps daily granularity and returns no secrets',async()=>{
 const row={token:'test-private-secret',accounts:[{id:'UCtest'}],oauth:{scopes:[scope]}};
 const fetchImpl=async(url,opt)=>{
  const u=new URL(url);assert.equal(opt.headers.Authorization,'Bearer '+row.token);assert.ok(!url.includes(row.token));
  const data=u.pathname.endsWith('/channels')?{items:[{id:'UCtest',contentDetails:{relatedPlaylists:{uploads:'UUtest'}}}]}:u.pathname.endsWith('/reports')?{columnHeaders:['day','views','estimatedMinutesWatched','averageViewDuration'].map(name=>({name})),rows:[['2026-12-06',20,10,30]]}:u.pathname.endsWith('/playlistItems')?{items:[{contentDetails:{videoId:'v1'}}]}:{items:[{id:'v1',snippet:{channelId:'UCtest'},status:{privacyStatus:'private',publishAt:'2026-12-08T15:00:00Z'}}]};
  return {ok:true,json:async()=>data};
 };
 const s=await readYoutubeScheduleContext({row,now,fetchImpl});
 assert.equal(s.analytics.status,'verified');assert.equal(s.analytics.rows[0].views,20);assert.equal(s.hourlyAudience,'unavailable');assert.equal(s.reservations.status,'verified_partial');assert.equal(s.reservations.items.length,1);assert.ok(!JSON.stringify(s).includes(row.token));
});
test('unit fixture: identity mismatch makes no analytics request',async()=>{let n=0;const r=await readYoutubeScheduleContext({row:{token:'t',accounts:[{id:'UCexpected'}],oauth:{scopes:[scope]}},fetchImpl:async()=>{n++;return {ok:true,json:async()=>({items:[{id:'UCother'}]})};}});assert.equal(n,1);assert.equal(r.analytics.status,'CHANNEL_IDENTITY_MISMATCH');});
