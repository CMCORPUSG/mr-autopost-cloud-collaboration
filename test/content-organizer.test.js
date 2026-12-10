import test from 'node:test';
import assert from 'node:assert/strict';
import {organizeContent,changeContentSlot,subtitleText,localEditorialDraft,assignTextFile} from '../web/src/content-organizer.js';
test('numbered covers and SRT associate even with typo, carousel stays separate',()=>{
const entries=[{path:'vide 5.mp4'},{path:'video 1.mp4'},{path:'portada 5.png',role:'cover'},{path:'001.jpg',role:'cover'},{path:'video 5.es.srt'},{path:'video 1 EN.srt'},{path:'imagen 1.png',role:'slide'}];
const o=organizeContent(entries);
assert.deepEqual(o.videos.map(v=>v.original),['video 1.mp4','vide 5.mp4']);
assert.deepEqual(o.records.slice(2).map(r=>r.slot),['cover:0','cover:1','es:0','en:1','slide:1']);
const swapped=organizeContent(changeContentSlot(entries,o,2,'cover:1'));
assert.equal(swapped.records[2].slot,'cover:1');assert.equal(swapped.records[3].slot,'cover:0');
assert.equal(entries[2].path,'portada 5.png');
});
test('per-piece drafts derive from actual SRT and no invented trend volume',()=>{
const a=subtitleText('1\n00:00:00,000 --> 00:00:03,000\nLos volcanes submarinos forman nuevas islas y ecosistemas.');
const b='Las microrredes solares generan energía renovable para comunidades.';
assert.ok(localEditorialDraft(a,'tiktok').hashtags.includes('#volcanes'));
assert.ok(localEditorialDraft(b,'youtube').hashtags.includes('#microrredes'));
assert.notEqual(localEditorialDraft(a,'youtube').title,localEditorialDraft(a,'tiktok').title);
assert.equal(localEditorialDraft('', 'facebook'),null);
assert.ok(!localEditorialDraft(a,'youtube',{format:'photos'}).hashtags.includes('#Shorts'));
});

test('carousel swap exchanges slots and preserves originals, including empty slot',()=>{
  const entries=Array.from({length:10},(_,i)=>({path:'escena '+(i+1)+'.png',role:'slide'}));
  const first=organizeContent(entries);
  const swapped=changeContentSlot(entries,first,7,'slide:2');
  const second=organizeContent(swapped);
  assert.equal(second.records[7].slot,'slide:2');assert.equal(second.records[1].slot,'slide:8');
  assert.equal(second.records[7].logical,'002.png');assert.equal(second.records[1].logical,'008.png');
  assert.equal(entries[7].path,'escena 8.png');
  const partial=entries.slice(2),p=organizeContent(partial),m=organizeContent(changeContentSlot(partial,p,0,'slide:1'));
  assert.equal(m.records[0].slot,'slide:1');assert.equal(m.records.some(x=>x.slot==='slide:3'),false);
});

test('musical carousel has no subtitle or teleprompter assignments',()=>{
 const e=[{path:'montaje.mp4',role:'carousel-video'},{path:'montaje.png',role:'carousel-cover'},{path:'montaje.es.srt'},{path:'guion montaje.txt'}];const o=organizeContent(e);assert.equal(o.records[1].slot,'cover:0');assert.equal(o.records[2].slot,'none');assert.ok(!o.records.some(x=>x.slot==='script:0'));
});

test('Spanish and English filenames, manual upload and swap stay attached to each Reel',()=>{
 const e=[{path:'video 1.mp4'},{path:'video 2.mp4'},{path:'reel 1 español.srt'},{path:'reel 2 inglés.srt'}];const o=organizeContent(e);assert.equal(o.records[2].slot,'es:0');assert.equal(o.records[3].slot,'en:1');
 const file={name:'any.srt',size:20,lastModified:1};const next=assignTextFile(e,o,file,'en:0');const n=organizeContent(next);assert.equal(n.records[4].slot,'en:0');
 const swapped=organizeContent(changeContentSlot(next,n,4,'en:1'));assert.equal(swapped.records[4].slot,'en:1');assert.equal(swapped.records[3].slot,'en:0');
 const replacement={name:'new.srt',size:30,lastModified:2};const replaced=organizeContent(assignTextFile(next,n,replacement,'en:0'));assert.equal(replaced.records[4].original,'new.srt');assert.equal(replaced.records[4].slot,'en:0');assert.equal(e.length,4);
});

test('thirty carousel images can be prepared and swapped without renaming originals',()=>{const e=Array.from({length:30},(_,i)=>({path:'escena '+(i+1)+'.png',role:'slide'}));const a=organizeContent(e);assert.equal(a.records.filter(r=>r.slot.startsWith('slide:')).length,30);const b=organizeContent(changeContentSlot(e,a,29,'slide:2'));assert.equal(b.records[29].slot,'slide:2');assert.equal(b.records[1].slot,'slide:30');assert.equal(e[29].path,'escena 30.png');});
