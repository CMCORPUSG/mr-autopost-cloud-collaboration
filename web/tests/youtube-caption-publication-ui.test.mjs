import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
test('new publication uses saved OAuth and does not request manual YouTube IDs or tokens',()=>{const src=readFileSync(new URL('../src/app.js',import.meta.url),'utf8');assert.doesNotMatch(src,/id="caption(?:Channel|Video|Token)"|caption-send:|caption-open:/);assert.match(src,/SRT español e inglés preparados/);assert.match(src,/scheduleOfficialCaptions/);assert.match(src,/runOfficialPublication\(api/);});
