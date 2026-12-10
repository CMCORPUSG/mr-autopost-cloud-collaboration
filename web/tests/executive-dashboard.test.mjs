import test from 'node:test';
import assert from 'node:assert/strict';
import { renderExecutiveDashboard } from '../src/executive-dashboard.js';
import { renderOfficialAnalytics } from '../src/official-analytics.js';
const brand={id:'b',name:'Canal Editorial',avatarProxyUrl:'/api/v1/local/profile-avatar?brandId=b'};
const accounts=[{platform:'youtube',name:'Canal',power:'ON',followers:3,posts:10,views:327,history:[{at:'2026-12-08T18:00:00Z',views:327}]}];
test('executive dashboard has brand, operations and real values without demo data',()=>{const html=renderExecutiveDashboard({brand,accounts});for(const v of ['exec-orb','Canal Editorial','Próximas publicaciones','Motor IA','Rendimiento por red','327','Sin próximas publicaciones confirmadas'])assert.ok(html.includes(v),v);assert.doesNotMatch(html,/Tendencia interactiva|\+18,5|DEMO|data-chart-point/);});
test('statistics are a focused view and do not duplicate charts or imply nonexistent posts',()=>{const html=renderOfficialAnalytics({brand,accounts,stats:{period:'today'},now:Date.parse('2026-12-08T19:00:00Z')});assert.match(html,/Tendencia interactiva/);assert.match(html,/Hallazgos clave/);assert.doesNotMatch(html,/Próximas publicaciones|Motor IA|Evolución semanal|Tendencia de visualizaciones acumuladas/);assert.equal((html.match(/data-chart-shell="official-trend"/g)||[]).length,1);});
test('dashboard distinguishes prepared and confirmed items and safely escapes brand name',()=>{const html=renderExecutiveDashboard({brand:{...brand,name:'<script>'},rows:[{title:'Pendiente falso',at:10000,network:'youtube'},{title:'Confirmado real',at:10000,network:'youtube',remote:{state:'remote_scheduled'}}],now:0});assert.match(html,/Confirmado real/);assert.doesNotMatch(html,/Pendiente falso|<script>/);});
