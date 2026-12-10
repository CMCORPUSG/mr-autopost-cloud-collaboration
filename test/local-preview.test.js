import test from 'node:test';
import assert from 'node:assert/strict';
import { previewKind, createLocalPreview } from '../web/src/local-preview.js';

test('preview only allows expected local image and video types', () => {
  assert.equal(previewKind('EXP.mp4','video/mp4'),'video');
  assert.equal(previewKind('001.png','image/png'),'image');
  assert.equal(previewKind('002.JPG',''),'image');
  for (const [n,m] of [['x.svg','image/svg+xml'],['x.png','text/html'],['x.mp4','video/webm'],['x.html','text/html']]) assert.equal(previewKind(n,m),null);
});
test('one active blob URL; replacing, errors and closing release it', () => {
  const created=[], released=[], nodes=[];
  const url={createObjectURL:f=>{ const s='blob:test/'+created.length; created.push(s); return s; },revokeObjectURL:s=>released.push(s)};
  const document={createElement:tag=>{const node={tagName:tag.toUpperCase(),removeAttribute(){},remove(){},pause(){},load(){},addEventListener(_,f){this.error=f;}};nodes.push(node);return node;}};
  const host={replaceChildren(node){this.node=node;}};
  const p=createLocalPreview({url,document});
  assert.equal(p.show({name:'01.mp4',type:'video/mp4',size:10},host),true);
  assert.equal(nodes[0].controls,true);
  assert.equal(p.show({name:'01.jpg',type:'image/jpeg',size:10},host),true);
  assert.deepEqual(released,[created[0]]);
  nodes[1].error();
  assert.deepEqual(released,created);
  assert.equal(p.show({name:'bad.svg',type:'image/svg+xml',size:1},host),false);
  p.clear();
  assert.equal(released.length,2);
});
