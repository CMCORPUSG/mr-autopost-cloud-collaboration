import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createSimulationHttpServer } from '../src/integration/simulation-http.js';

function sha(x) {
  return createHash('sha256').update(x, 'utf8').digest('hex');
}

test('endpoints /api/v1/ai/*: sesión, CSRF, estado sin secretos, conexiones cifradas, plan editorial, calendario y memoria', async t => {
  const server = createSimulationHttpServer({ demoOnly: true });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port;

  // Sin sesión -> 401
  assert.equal((await fetch(`${base}/api/v1/ai/status`)).status, 401);

  const boot = await fetch(`${base}/api/v1/demo/bootstrap`);
  const cookie = boot.headers.get('set-cookie').split(';')[0];
  const { csrf } = await boot.json();

  const get = (path) => fetch(`${base}${path}`, { headers: { cookie } });
  const post = (path, body, extra = {}) => fetch(`${base}${path}`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json', 'x-csrf-token': csrf, ...extra },
    body: JSON.stringify(body)
  });

  // 1. Estado IA: 0 tokens en reposo, adaptadores oficiales + condicionados visibles
  const statusRes = await get('/api/v1/ai/status?channelId=demo');
  assert.equal(statusRes.status, 200);
  const statusData = await statusRes.json();
  assert.equal(statusData.idle.idleTokensConsumed, 0);
  assert.equal(statusData.networkAiEnabled, false);
  assert.equal(statusData.providers.find(p => p.provider === 'gemini').adapterStatus, 'official_rest_implemented');
  assert.equal(statusData.providers.find(p => p.provider === 'muse').adapterStatus, 'conditional_official_pending');

  // 2. CSRF obligatorio en POST
  assert.equal((await post('/api/v1/ai/connections', { provider: 'gemini' }, { 'x-csrf-token': 'bad' })).status, 403);

  // 3. Registrar conexión cifrada y verificar que nunca devuelve secreto; rechaza cookie_session
  const badConn = await post('/api/v1/ai/connections', { channelId: 'demo', provider: 'claude', authMode: 'cookie_session', secret: 'cookie-123456' });
  assert.equal(badConn.status, 400);

  const addConn = await post('/api/v1/ai/connections', {
    channelId: 'demo',
    connectionId: 'http-gem-1',
    provider: 'gemini',
    authMode: 'api_byok',
    secret: 'sk-' + 'http-test-secret-001',
    capabilities: ['strategy']
  });
  assert.equal(addConn.status, 200);
  const { connection } = await addConn.json();
  assert.equal(connection.hasEncryptedSecret, true);
  assert.equal(connection.secret, undefined);

  assert.equal((await post('/api/v1/ai/connections', { channelId:'canal-2', action:'revoke', connectionId:'http-gem-1' })).status, 403);
  assert.equal((await post('/api/v1/ai/connections', { channelId:'demo', provider:'gpt', secret:'not-a-demo-secret' })).status, 400);
  // 4. Plan editorial guion-primero vía HTTP (determinista, 0 créditos) y bloqueo de useAi: true sin red autorizada
  const blockedAi = await post('/api/v1/ai/editorial/plan', {
    channelId: 'demo',
    theme: 'Energía solar',
    scriptText: 'Guion completo de prueba sobre energía solar comunitaria y redes inteligentes.',
    useAi: true
  });
  assert.equal(blockedAi.status, 400);

  const planRes = await post('/api/v1/ai/editorial/plan', {
    channelId: 'demo',
    theme: 'Energía solar',
    focus: 'Eficiencia en viviendas',
    objective: 'Educar a la audiencia',
    scriptText: 'Las microrredes solares optimizan el consumo eléctrico doméstico y reducen cortes en ciudades de Estados Unidos, México y Perú.',
    videos: [{ pieceId: 'v1', contentDigest: sha('v1'), selectedPlatforms: ['youtube', 'instagram'] }],
    targetDate: '2026-12-15',
    targetMarkets: ['US', 'MX', 'PE'],
    useAi: false
  });
  assert.equal(planRes.status, 200);
  const planData = await planRes.json();
  assert.equal(planData.aiTokensConsumed, 0);
  assert.deepEqual(Object.keys(planData.pieceProposals[0].adaptations).sort(), ['instagram', 'youtube']);

  // 5. Calendario internacional y recomendación por redes seleccionadas
  const calRes = await get('/api/v1/ai/calendar?channelId=demo&view=annual&year=2028&markets=US,MX');
  assert.equal(calRes.status, 200);
  const calData = await calRes.json();
  assert.equal(calData.leapYear, true);
  assert.equal(calData.months.length, 12);

  const recRes = await post('/api/v1/ai/calendar/recommend', {
    channelId: 'demo', date: '2026-07-04', selectedPlatforms: ['youtube'], targetMarkets: ['US'], channelThemes: ['history']
  });
  assert.equal(recRes.status, 200);
  const recData = await recRes.json();
  assert.deepEqual(recData.slots.map(s => s.platform), ['youtube']);

  // 6. Métricas + Memoria editorial aislada por canal (0 tokens IA)
  const metRes = await post('/api/v1/ai/metrics', {
    channelId: 'demo', publicationId: 'pub-1', platform: 'youtube', format: 'short', window: '7d', views: 900, retentionPct: 76
  });
  assert.equal(metRes.status, 200);

  const memDemo = await (await get('/api/v1/ai/memory?channelId=demo')).json();
  const memOther = await (await get('/api/v1/ai/memory?channelId=canal-2')).json();
  assert.equal(memDemo.memory.counts.outcomes, 1);
  assert.equal(memOther.memory.counts.outcomes, 0);
  assert.equal(memDemo.aiTokensConsumed, 0);
});
