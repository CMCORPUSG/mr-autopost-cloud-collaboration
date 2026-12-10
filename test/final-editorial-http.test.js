import test from 'node:test';
import assert from 'node:assert/strict';
import { createSimulationHttpServer } from '../src/integration/simulation-http.js';

test('editorial pilot HTTP: explicit demo, session and CSRF, zero remote actions', async t => {
  const server = createSimulationHttpServer({ demoOnly: true });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port;
  const url = base + '/api/v1/demo/editorial-pilot';
  const boot = await fetch(base + '/api/v1/demo/bootstrap');
  const cookie = boot.headers.get('set-cookie').split(';')[0];
  const data = await boot.json();
  assert.equal(data.authenticated, false);
  const post = (body, extra = {}) => fetch(url, { method: 'POST',
    headers: { cookie, 'content-type': 'application/json', 'x-csrf-token': data.csrf, ...extra },
    body: JSON.stringify(body) });
  assert.equal((await post({ confirmed: true }, { cookie: '' })).status, 401);
  assert.equal((await post({ confirmed: true }, { 'x-csrf-token': 'wrong' })).status, 403);
  assert.equal((await post({ confirmed: false })).status, 400);
  assert.equal((await post({ confirmed: true, script: 'private text' })).status, 400);
  const response = await post({ confirmed: true });
  assert.equal(response.status, 200);
  const pilot = await response.json();
  assert.equal(pilot.mode, 'simulation_pilot');
  assert.equal(pilot.aiTokensConsumed, 0);
  assert.equal(pilot.estimatedAdditionalCost, 0);
  assert.equal(pilot.remoteAction, 'none');
  assert.equal(pilot.persistence, 'memory_only');
  assert.equal(pilot.channelId, 'pilot-channel-01');
  assert.deepEqual([...new Set(pilot.batchResult.results.map(x=>x.platform))].sort(), ['facebook','instagram','tiktok','youtube']);
  assert.ok(pilot.batchResult.results.every(x=>x.remoteAction==='none'));
});
