import test from 'node:test';
import assert from 'node:assert/strict';
import { range, history, comparePeriod, renderOfficialAnalytics } from '../src/official-analytics.js';
const now=Date.parse('2026-12-08T18:00:00Z');
const account={platform:'youtube',name:'Canal',followers:3,posts:10,views:313,history:[{at:'2026-12-07T18:00:00Z',views:300},{at:'2026-12-08T15:00:00Z',views:null},{at:'2026-12-08T17:00:00Z',views:313}]};
test('official snapshots exclude missing values, compare last actual readings, never sum counters',()=>{assert.equal(history(account,'views').length,2);const p=comparePeriod(account,'views',range('today',null,null,now));assert.equal(p.value,313);assert.equal(p.previous,300);assert.equal(p.count,1);});
test('official BI preserves chart layout and exact provider tooltip values',()=>{const html=renderOfficialAnalytics({accounts:[account],brand:{id:'test'},stats:{period:'today',hidden:new Set()},detail:true,now});assert.match(html,/Tendencia interactiva/);assert.match(html,/data-value="313"/);assert.match(html,/data-diff="\+13"/);assert.doesNotMatch(html,/data-value="0"/);assert.doesNotMatch(html,/DEMO/);assert.match(html,/N\/D/);assert.match(html,/Mapa de calor/);});
test('custom range uses Lima calendar boundaries',()=>{const r=range('custom','2026-12-01','2026-12-08',now);assert.equal(r.start,Date.parse('2026-12-01T05:00:00Z'));assert.equal(r.end,Date.parse('2026-12-09T05:00:00Z'));assert.equal(r.valid,true);});
