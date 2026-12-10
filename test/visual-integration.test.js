import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { once } from 'node:events';
import { createSimulationHttpServer } from '../src/integration/simulation-http.js';

import { renderExecutiveDashboard } from '../web/src/executive-dashboard.js';
import { t, setLanguage } from '../web/src/i18n/index.js';

test('Muse visual identity is used by the same integrated application', async () => {
  const html = await readFile(new URL('../web/index.html', import.meta.url), 'utf8');
  assert.match(html, /assets\/logo-horizontal-dark\.svg/);
  assert.match(html, /src\/app\.js/);
  assert.match(html, /connect-src 'self'/);
  const app = await readFile(new URL('../web/src/app.js', import.meta.url), 'utf8');
  const execDash = await readFile(new URL('../web/src/executive-dashboard.js', import.meta.url), 'utf8');
  assert.match(execDash, /exec-hero/);
  assert.match(app, /renderExecutiveDashboard/);
  assert.match(app, /V\.carga/);
  assert.match(app, /V\.pausa/);
});

test('Premium V3 theme selector and charts stay local, honest and CSP-safe', async () => {
  const html = await readFile(new URL('../web/index.html', import.meta.url), 'utf8');
  for (const mode of ['light', 'dark', 'auto']) assert.match(html, new RegExp(`data-theme-choice="${mode}"`));
  assert.match(html, /class="skeleton"/);
  const app = await readFile(new URL('../web/src/app.js', import.meta.url), 'utf8');
  const execDash = await readFile(new URL('../web/src/executive-dashboard.js', import.meta.url), 'utf8');
  assert.match(app, /localStorage\.setItem\('theme', themeMode\)/);
  assert.match(app, /prefers-color-scheme: light/);
  setLanguage('es');
  const renderedDash = renderExecutiveDashboard({ brand: { id: 'b1', name: 'Marca' }, officialMode: true });
  assert.match(renderedDash, /CENTRO DE CONTROL · MR AUTOPOST CLOUD|Centro de control · MR AUTOPOST CLOUD/i);
  assert.match(renderedDash, /ANALIZAR CON EL CEREBRO IA/);
  assert.match(execDash, /dashboard\.eyebrow/);
  assert.match(execDash, /dashboard\.analyzeBrain/);
  const components = await readFile(new URL('../web/src/components.js', import.meta.url), 'utf8');
  for (const fn of ['lineChart', 'donutChart', 'heatmap', 'agentOrbit']) assert.match(components, new RegExp(`function ${fn}|const ${fn}`));
  const design = await readFile(new URL('../DESIGN.md', import.meta.url), 'utf8');
  assert.match(design, /Zero Storage visible/);
});

test('integrated HTTP server serves only named brand SVGs, with no new publishing capability', async t => {
  const server = createSimulationHttpServer({demoOnly:true});
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {server.closeAllConnections();server.close();});
  const origin = 'http://127.0.0.1:'+server.address().port;
  const main = await fetch(origin);
  assert.equal(main.status, 200);
  assert.match(main.headers.get('content-security-policy'), /connect-src 'self'/);
  for (const name of ['favicon','isotipo','logo-horizontal-dark','logo-horizontal-light','illustration-multichannel']) {
    const res = await fetch(origin+'/assets/'+name+'.svg');
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /image\/svg\+xml/);
    assert.doesNotMatch(await res.text(), /<script|foreignObject|\son\w+=/i);
  }
  assert.equal((await fetch(origin+'/assets/unknown.svg')).status,404);
  assert.equal((await fetch(origin+'/tests/integration-e2e.test.mjs')).status,404);
  assert.equal((await fetch(origin+'/api/v1/capabilities')).status,401);
});
