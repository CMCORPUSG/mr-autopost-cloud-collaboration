import test from 'node:test';
import assert from 'node:assert/strict';
import { readYoutubeEditorialResearch } from '../src/integration/youtube-editorial-research.js';
test('YouTube research uses selected account, one search, verified public stats and no fabricated numbers',async()=>{
 const calls=[];
 const out=await readYoutubeEditorialResearch({row:{token:'mock',accounts:[{id:'UC-test'}]},accountId:'UC-test',analysis:{extractedTerms:['historia','misterio']},fetchImpl:async(url,opts)=>{
 const u=new URL(url);calls.push(u.pathname);
 assert.equal(opts.headers.Authorization,'Bearer mock');
 const items=u.pathname.endsWith('/channels')?[{id:'UC-test'}]:u.pathname.endsWith('/search')?[{id:{videoId:'abcdefghijk'}}]:[{id:'abcdefghijk',status:{privacyStatus:'public'},snippet:{title:'Historia',publishedAt:'2026-12-01T00:00:00Z'},statistics:{viewCount:'20'}}];
 return {ok:true,json:async()=>({items})};
 }});
 assert.equal(out.status,'verified');assert.equal(out.results[0].views,20);assert.equal(out.results[0].likes,null);
 assert.deepEqual(calls,['/youtube/v3/channels','/youtube/v3/search','/youtube/v3/videos']);
 await assert.rejects(()=>readYoutubeEditorialResearch({row:{token:'mock',accounts:[{id:'other'}]},accountId:'UC-test',analysis:{extractedTerms:['historia']}}),{code:'YOUTUBE_RESEARCH_ACCOUNT_REQUIRED'});
});
