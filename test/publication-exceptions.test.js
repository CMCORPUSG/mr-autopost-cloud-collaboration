import test from 'node:test';
import assert from 'node:assert/strict';
import { relevantExceptions } from '../web/src/publication-exceptions.js';
test('only selected destinations, grouped once per action',()=>{
 const a=relevantExceptions([{format:'narrated',networks:['facebook']},{format:'narrated',networks:['facebook']}]);
 assert.equal(a.length,2);assert.ok(a.every(x=>x.platform==='facebook'));
 assert.ok(a.some(x=>x.id==='fb-auto-tags'));assert.ok(!a.some(x=>x.status==='optional'));
});
test('musical montage excludes captions and photo-specific exceptions',()=>{
 const a=relevantExceptions([{format:'music',networks:['youtube','instagram']}]);
 assert.deepEqual(a.map(x=>x.id).sort(),['ig-cover','yt-short-cover']);
});
test('photo carousel requires only relevant platform alternatives',()=>{
 const a=relevantExceptions([{format:'photos',networks:['instagram','tiktok']}]);
 assert.ok(a.some(x=>x.id==='ig-photos'));assert.ok(a.some(x=>x.id==='tt-photos'));assert.ok(!a.some(x=>x.id==='ig-srt'));
 assert.deepEqual(relevantExceptions([]),[]);
});

test('YouTube Community and TikTok music are distinguished from Shorts and narrated videos',()=>{
 const rows=relevantExceptions([{format:'photos',networks:['youtube','tiktok']}]);
 assert.ok(rows.some(x=>x.id==='yt-community'));assert.ok(rows.some(x=>x.id==='tt-photo-music'));assert.ok(!rows.some(x=>x.id==='tt-music'||x.id==='yt-srt'||x.id==='yt-short-cover'));
});
