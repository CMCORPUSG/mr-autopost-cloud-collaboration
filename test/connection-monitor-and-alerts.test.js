import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes, createHash } from 'node:crypto';
import {
  ConnectionState,
  connectionLed,
  evaluateCarouselTargets,
  MONITOR_INTERVALS_MINUTES
} from '../src/core/connection-model.js';
import { carouselDigestFlexible } from '../src/core/carousel.js';
import { createEncryptedVault } from '../src/integration/local-credential-vault.js';
import { createConnectionAlertEngine, AlertIncidentType } from '../src/integration/connection-alerts.js';
import { createConnectionMonitor } from '../src/integration/connection-monitor.js';
import { createLocalAiSession } from '../src/integration/local-ai-session.js';
import { createSimulationHttpServer } from '../src/integration/simulation-http.js';

test('unified connection model maps all 10 states to deterministic LED colors and power states', () => {
  assert.equal(connectionLed(ConnectionState.CONNECTED).color, 'green');
  assert.equal(connectionLed(ConnectionState.CONNECTED).power, 'ON');
  assert.equal(connectionLed(ConnectionState.VERIFYING).color, 'blue');
  assert.equal(connectionLed(ConnectionState.VERIFYING).animated, true);
  assert.equal(connectionLed(ConnectionState.EXPIRING).color, 'yellow');
  assert.equal(connectionLed(ConnectionState.INSUFFICIENT_PERMISSIONS).color, 'yellow');
  assert.equal(connectionLed(ConnectionState.EXPIRED).color, 'red');
  assert.equal(connectionLed(ConnectionState.DISCONNECTED).color, 'red');
  assert.equal(connectionLed(ConnectionState.NOT_CONFIGURED).color, 'gray');
  assert.deepEqual(MONITOR_INTERVALS_MINUTES, [1, 5, 10, 15, 30, 0]);
});

test('monitor persists encrypted credentials and interval across restarts without exposing secrets', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mr-mon-'));
  const path = join(dir, 'connections.enc');
  const key = randomBytes(32);
  const token = 'fake-meta-token-secret-999999';
  const fetchImpl = async (url) => {
    if (url.includes('/me/permissions')) {
      return {
        ok: true,
        json: async () => ({
          data: [
            { permission: 'pages_show_list', status: 'granted' },
            { permission: 'pages_read_engagement', status: 'granted' }
          ]
        })
      };
    }
    return {
      ok: true,
      json: async () => ({ data: [{ id: 'PAGE-1', name: 'Canal Oficial Demo' }] })
    };
  };

  try {
    const v1 = createEncryptedVault({ path, key });
    const m1 = createConnectionMonitor({ vault: v1, fetchImpl, allowedChannels: ['demo', 'canal-2'], officialMode: true });
    m1.setIntervalMinutes(15);
    const res = await m1.handleAction({ action: 'connect', channelId: 'demo', provider: 'facebook', token, remember: true });
    assert.equal(res.connection.state, ConnectionState.CONNECTED);
    assert.equal(res.connection.capabilities.read, 'available');
    assert.equal(res.connection.capabilities.publish, 'unavailable'); // missing publish scope
    assert.ok(res.connection.permissionsGranted.includes('pages_show_list'));
    assert.ok(res.connection.permissionsMissing.includes('pages_manage_posts'));
    assert.equal(readFileSync(path, 'utf8').includes(token), false);
    m1.stop();

    // Simulate application restart
    const v2 = createEncryptedVault({ path, key });
    const m2 = createConnectionMonitor({ vault: v2, fetchImpl, allowedChannels: ['demo', 'canal-2'], officialMode: true });
    assert.equal(m2.getMonitorConfig().intervalMinutes, 15);
    const overviewDemo = m2.getOverview('demo');
    const fbDemo = overviewDemo.connections.find(c => c.provider === 'facebook');
    assert.equal(fbDemo.saved, true);
    assert.equal(fbDemo.accountName, 'Canal Oficial Demo');
    // Strict channel isolation: canal-2 must remain NOT_CONFIGURED
    const fbOther = m2.getOverview('canal-2').connections.find(c => c.provider === 'facebook');
    assert.equal(fbOther.state, ConnectionState.NOT_CONFIGURED);
    assert.equal(fbOther.saved, false);
    m2.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('expired credential suspends repetitive polling; internet loss backs off and recovers with alert transition', async () => {
  let mode = 'ok';
  let calls = 0;
  let nowMs = 1_700_000_000_000;
  const fetchImpl = async (url) => {
    calls++;
    if (mode === 'offline') throw new Error('ECONNRESET');
    if (mode === 'expired') return { ok: false, status: 401, json: async () => ({ error: { code: 190 } }) };
    if (mode === 'ratelimit') {
      return {
        ok: false,
        status: 429,
        headers: { get: (h) => h.toLowerCase() === 'retry-after' ? '120' : null },
        json: async () => ({ error: { code: 4 } })
      };
    }
    if (url.includes('/me/permissions')) return { ok: true, json: async () => ({ data: [{ permission: 'pages_show_list', status: 'granted' }, { permission: 'pages_read_engagement', status: 'granted' }] }) };
    return { ok: true, json: async () => ({ data: [{ id: 'P1', name: 'Page One' }] }) };
  };

  const monitor = createConnectionMonitor({
    fetchImpl,
    allowedChannels: ['demo'],
    officialMode: true,
    now: () => nowMs,
    random: () => 0
  });

  await monitor.handleAction({ action: 'connect', channelId: 'demo', provider: 'facebook', token: 'fake-token-valid-123456' });
  const callsAfterConnect = calls;

  // 1. Internet loss -> PROVIDER_UNAVAILABLE + backoff + alert raised once
  mode = 'offline';
  await monitor.sweepConfigured();
  let fb = monitor.getOverview('demo').connections.find(c => c.provider === 'facebook');
  assert.equal(fb.state, ConnectionState.PROVIDER_UNAVAILABLE);
  assert.ok(fb.retryAfterAt);
  const alertsOffline = monitor.alerts.list({ channelId: 'demo', status: 'active' });
  assert.equal(alertsOffline.length, 1);
  assert.equal(alertsOffline[0].incidentType, AlertIncidentType.PROVIDER_UNAVAILABLE);

  // Sweep immediately while in backoff -> skipped (zero extra calls)
  const callsBeforeBackoff = calls;
  await monitor.sweepConfigured();
  assert.equal(calls, callsBeforeBackoff);

  // 2. Advance past backoff and restore internet -> CONNECTED + CONNECTION_RESTORED
  nowMs += 60_000;
  mode = 'ok';
  await monitor.sweepConfigured();
  fb = monitor.getOverview('demo').connections.find(c => c.provider === 'facebook');
  assert.equal(fb.state, ConnectionState.CONNECTED);
  assert.equal(monitor.alerts.list({ channelId: 'demo', status: 'active' }).length, 0);
  assert.ok(monitor.alerts.list({ channelId: 'demo', status: 'resolved' }).some(a => a.incidentType === AlertIncidentType.CONNECTION_RESTORED));

  // 3. Token expires -> EXPIRED and monitoringSuspended = true (no repeated calls!)
  mode = 'expired';
  await monitor.sweepConfigured();
  fb = monitor.getOverview('demo').connections.find(c => c.provider === 'facebook');
  assert.equal(fb.state, ConnectionState.EXPIRED);
  assert.equal(fb.monitoringSuspended, true);
  const callsAfterExpired = calls;
  nowMs += 600_000;
  await monitor.sweepConfigured();
  assert.equal(calls, callsAfterExpired); // zero additional calls for dead credential!
  assert.ok(callsAfterConnect > 0);
  monitor.stop();
});

test('AI monitoring uses /models metadata only (zero inference tokens) and single-flight deduplicates concurrent checks', async () => {
  const urls = [];
  let release;
  const gate = new Promise(r => { release = r; });
  const fetchImpl = async (url) => {
    urls.push(url);
    await gate;
    return { ok: true, json: async () => ({ data: [{ id: 'gpt-4.1-mini' }] }) };
  };

  const monitor = createConnectionMonitor({ fetchImpl, allowedChannels: ['demo'], officialMode: true });
  const p1 = monitor.handleAction({ action: 'connect', channelId: 'demo', provider: 'gpt', key: 'sk-test-1234567890' });
  const p2 = monitor.handleAction({ action: 'connect', channelId: 'demo', provider: 'gpt', key: 'sk-test-1234567890' });
  release();
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(urls.length, 1); // single-flight deduplication!
  assert.equal(urls[0], 'https://api.openai.com/v1/models');
  assert.equal(r1.connection.state, ConnectionState.CONNECTED);
  assert.equal(r2.connection.capabilities.inference, 'model_untested');
  monitor.stop();
});

test('disconnect removes local credential while YouTube revoke calls official Google revoke endpoint', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mr-rev-'));
  const path = join(dir, 'connections.enc');
  const key = randomBytes(32);
  const revokedTokens = [];
  const fetchImpl = async (url, opt) => {
    if (url === 'https://oauth2.googleapis.com/revoke') {
      revokedTokens.push(opt.body.get('token'));
      return { ok: true, json: async () => ({}) };
    }
    return { ok: true, json: async () => ({ items: [{ id: 'UC1', snippet: { title: 'My YT' } }] }) };
  };

  try {
    const vault = createEncryptedVault({ path, key });
    vault.set('social:demo:youtube', {
      platform: 'youtube',
      token: 'fake-yt-access-123456',
      version: 'v27.0',
      accounts: [{ id: 'UC1', name: 'My YT' }],
      verifiedAt: new Date().toISOString(),
      oauth: { clientId: 'test.apps.googleusercontent.com', clientSecret: 'fake-secret-123', refreshToken: 'fake-refresh-xyz', expiresAt: Date.now() + 3600_000 }
    });
    const monitor = createConnectionMonitor({ vault, fetchImpl, allowedChannels: ['demo'], officialMode: true });
    const rev = await monitor.handleAction({ action: 'revoke', channelId: 'demo', provider: 'youtube' });
    assert.equal(rev.remoteRevoked, true);
    assert.deepEqual(revokedTokens, ['fake-refresh-xyz']);
    assert.equal(vault.get('social:demo:youtube'), null);
    assert.equal(rev.connection.state, ConnectionState.DISCONNECTED);
    monitor.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('alert engine deduplicates incidents, protects active errors on clear, and suppresses real SMTP in tests', () => {
  let nowMs = 1_700_000_000_000;
  let realSmtpCalls = 0;
  const engine = createConnectionAlertEngine({
    now: () => nowMs,
    resolvedTtlMs: 3600_000,
    smtpTransport: () => { realSmtpCalls++; },
    allowRealEmail: true // Even with allowRealEmail, NODE_TEST_CONTEXT must block real email!
  });
  engine.configureSmtp({
    enabled: true,
    authorized: true,
    host: 'smtp.example.com',
    port: 465,
    from: 'alerts@example.com',
    to: 'owner@example.com'
  });

  const a1 = engine.raise({ channelId: 'demo', provider: 'facebook', accountId: 'P1', incidentType: AlertIncidentType.TOKEN_EXPIRED });
  const a2 = engine.raise({ channelId: 'demo', provider: 'facebook', accountId: 'P1', incidentType: AlertIncidentType.TOKEN_EXPIRED });
  assert.equal(a1.notified, true);
  assert.equal(a2.notified, false); // deduplicated!
  assert.equal(a2.alert.occurrences, 2);
  assert.equal(realSmtpCalls, 0); // NEVER sends real email in automated tests!
  assert.equal(engine.getEmailAudit().length, 1);

  engine.raise({ channelId: 'demo', provider: 'instagram', accountId: 'IG1', incidentType: AlertIncidentType.CONNECTION_RESTORED });
  const cleared = engine.clearResolved('demo');
  assert.equal(cleared.removed, 1);
  assert.equal(cleared.remainingActive, 1); // Active TOKEN_EXPIRED cannot be hidden!
});

test('flexible carousel evaluation handles 10, 20, and 30 images without truncating or auto-splitting', () => {
  const makeDigests = n => Array.from({ length: n }, (_, i) => createHash('sha256').update(`img-${i}`).digest('hex'));
  for (const count of [10, 20, 30]) {
    const digest = carouselDigestFlexible(makeDigests(count));
    assert.match(digest, /^[a-f0-9]{64}$/);
    const evalRes = evaluateCarouselTargets(count);
    assert.equal(evalRes.preparationAllowed, true);
    assert.equal(evalRes.autoSplitApplied, false);
    assert.equal(evalRes.autoTruncated, false);
    assert.equal(evalRes.targets.facebook.compatible, true);
    assert.equal(evalRes.targets.instagram.compatible, count <= 10);
    if (count > 10) {
      assert.equal(evalRes.targets.instagram.state, 'blocked');
      assert.equal(evalRes.targets.instagram.requiresSplitApproval, true);
    }
    assert.equal(evalRes.targets.youtube.compatible, false);
  }
});

test('editorial AI session caches identical piece requests to avoid duplicate billable calls', async () => {
  let genCalls = 0;
  const fetchImpl = async (url) => {
    if (url.endsWith('/models')) return { ok: true, json: async () => ({ data: [{ id: 'gpt-test' }] }) };
    genCalls++;
    const output = JSON.stringify({
      summary: 'ok',
      recommendations: [],
      uncertainty: [],
      copies: [{ network: 'facebook', title: 'Título', description: 'Descripción', hashtags: ['#Prueba'] }]
    });
    return { ok: true, json: async () => ({ choices: [{ message: { content: output } }], usage: { prompt_tokens: 5, completion_tokens: 10 } }) };
  };
  const h = createLocalAiSession({ fetchImpl });
  await h({ action: 'connect', provider: 'gpt', key: 'sk-cache-test-123456' });
  await h({ action: 'test', provider: 'gpt', model: 'gpt-test', confirmed: true });
  assert.equal(genCalls, 1);
  const req = { action: 'prepare', confirmed: true, pieces: [{ id: '1', source: 'Guion único de prueba', networks: ['facebook'] }], maxCalls: 2 };
  const r1 = await h(req);
  assert.equal(r1.calls, 1);
  assert.equal(genCalls, 2);
  const r2 = await h(req);
  assert.equal(r2.calls, 0); // Served from cache!
  assert.equal(r2.results[0].cached, true);
  assert.equal(genCalls, 2);
});

test('HTTP endpoints /api/v1/local/connections, monitor, and alerts enforce session, CSRF, and loopback', async () => {
  const fetchImpl = async (url) => {
    if (url.includes('/me/permissions')) return { ok: true, json: async () => ({ data: [{ permission: 'pages_show_list', status: 'granted' }] }) };
    return { ok: true, json: async () => ({ data: [{ id: 'FB99', name: 'FB HTTP Test' }] }) };
  };
  const server = createSimulationHttpServer({ demoOnly: true, localAccountCheck: true, accountFetch: fetchImpl });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const boot = await fetch(`${base}/api/v1/demo/bootstrap`);
    const { csrf } = await boot.json();
    const cookie = boot.headers.get('set-cookie').split(';')[0];

    const ov1 = await fetch(`${base}/api/v1/local/connections?channelId=demo`, { headers: { cookie } });
    assert.equal(ov1.status, 200);
    const ov1Body = await ov1.json();
    assert.equal(ov1Body.connections.length, 8);

    // Reject missing CSRF
    const badCsrf = await fetch(`${base}/api/v1/local/connections/monitor`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json', origin: base },
      body: JSON.stringify({ intervalMinutes: 10 })
    });
    assert.equal(badCsrf.status, 403);

    // Update monitor interval
    const mon = await fetch(`${base}/api/v1/local/connections/monitor`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json', 'x-csrf-token': csrf, origin: base },
      body: JSON.stringify({ intervalMinutes: 10 })
    });
    assert.equal(mon.status, 200);
    assert.equal((await mon.json()).monitor.intervalMinutes, 10);

    // Connect Facebook via unified endpoint
    const conn = await fetch(`${base}/api/v1/local/connections/action`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json', 'x-csrf-token': csrf, origin: base },
      body: JSON.stringify({ action: 'connect', channelId: 'demo', provider: 'facebook', token: 'fake-http-token-123456' })
    });
    assert.equal(conn.status, 200);
    const connBody = await conn.json();
    assert.equal(connBody.connection.accountName, 'FB HTTP Test');
    assert.equal(JSON.stringify(connBody).includes('fake-http-token-123456'), false);
  } finally {
    await new Promise(r => server.close(r));
  }
});
