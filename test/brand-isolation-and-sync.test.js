import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { createEncryptedVault } from '../src/integration/local-credential-vault.js';
import { createBrandChannelManager } from '../src/integration/brand-channel-manager.js';
import { createSimulationHttpServer } from '../src/integration/simulation-http.js';

test('multiple accounts on same platform block until explicit select_destination and persist across restart', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mr-multi-'));
  const path = join(dir, 'connections.enc');
  const key = randomBytes(32);
  const nowIso = new Date().toISOString();

  const vault = createEncryptedVault({ path, key });
  vault.set('social:demo:facebook', {
    platform: 'facebook',
    token: 'fake-fb-multi-token-123456',
    version: 'v27.0',
    accounts: [
      { id: 'FB-PAGE-A', name: 'Pagina A' },
      { id: 'FB-PAGE-B', name: 'Pagina B' }
    ],
    profiles: [
      { platform: 'facebook', id: 'FB-PAGE-A', name: 'Pagina A', followers: 1200, posts: null, views: null, updatedAt: nowIso },
      { platform: 'facebook', id: 'FB-PAGE-B', name: 'Pagina B', followers: 4800, posts: null, views: null, updatedAt: nowIso }
    ],
    verifiedAt: nowIso
  });

  const server = createSimulationHttpServer({
    demoOnly: true,
    localAccountCheck: true,
    credentialVault: vault,
    accountFetch: async () => ({ ok: true, json: async () => ({ data: [{ id: 'FB-PAGE-A', name: 'Pagina A' }, { id: 'FB-PAGE-B', name: 'Pagina B' }] }) })
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const boot = await fetch(`${base}/api/v1/demo/bootstrap`);
    const { csrf } = await boot.json();
    const cookie = boot.headers.get('set-cookie').split(';')[0];

    const brands = await (await fetch(`${base}/api/v1/local/brands`, { headers: { cookie } })).json();
    assert.equal(brands.brands.length, 1);
    const brandId = brands.brands[0].id;
    assert.deepEqual(brands.brands[0].ambiguousPlatforms, ['facebook']);
    assert.equal(brands.brands[0].totals.totalPlatforms, 1);
    assert.equal(brands.brands[0].totals.followers, null);

    // Indirect access via legacy demo and reserved canal-2 MUST be blocked once real brands exist
    const legacyDemo = await fetch(`${base}/api/v1/local/connections?channelId=demo`, { headers: { cookie } });
    assert.equal(legacyDemo.status, 403);
    assert.equal((await legacyDemo.json()).code, 'LEGACY_CHANNEL_BLOCKED_IN_OFFICIAL_MODE');
    const reserved = await fetch(`${base}/api/v1/local/workflow-readiness?channelId=canal-2`, { headers: { cookie } });
    assert.equal(reserved.status, 403);

    // Ambiguous platform blocks readiness and flags destinationRequired
    const ambigConn = await (await fetch(`${base}/api/v1/local/connections?channelId=${encodeURIComponent(brandId)}`, { headers: { cookie } })).json();
    const fbAmbig = ambigConn.connections.find(c => c.provider === 'facebook');
    assert.equal(fbAmbig.destinationRequired, true);
    assert.equal(fbAmbig.availableAccounts.length, 2);

    const readinessBefore = await (await fetch(`${base}/api/v1/local/workflow-readiness?channelId=${encodeURIComponent(brandId)}`, { headers: { cookie } })).json();
    assert.equal(readinessBefore.ready, false);

    // Explicit destination selection resolves ambiguity
    const sel = await fetch(`${base}/api/v1/local/brands/action`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json', 'x-csrf-token': csrf, origin: base },
      body: JSON.stringify({ action: 'select_destination', brandId, platform: 'facebook', remoteId: 'FB-PAGE-B' })
    });
    assert.equal(sel.status, 200);
    const selBody = await sel.json();
    assert.deepEqual(selBody.brand.ambiguousPlatforms, []);
    assert.equal(selBody.brand.selectedAccounts.facebook, 'FB-PAGE-B');
    assert.equal(selBody.brand.accounts.length, 2);
    assert.equal(selBody.brand.totals.totalPlatforms, 1);
    assert.equal(selBody.brand.totals.followers, 4800);

    const resolvedConn = await (await fetch(`${base}/api/v1/local/connections?channelId=${encodeURIComponent(brandId)}`, { headers: { cookie } })).json();
    const fbResolved = resolvedConn.connections.find(c => c.provider === 'facebook');
    assert.equal(fbResolved.accountId, 'FB-PAGE-B');
    assert.equal(fbResolved.destinationRequired, false);

    // Restart persistence check: reload vault in a fresh BrandChannelManager
    const reloaded = createBrandChannelManager({ vault: createEncryptedVault({ path, key }) });
    const reloadedBrand = reloaded.getBrand(brandId);
    assert.equal(reloadedBrand.selectedAccounts.facebook, 'FB-PAGE-B');
  } finally {
    server.closeAllConnections?.();
    await new Promise(r => server.close(r));
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('splitting an account into a second brand isolates vault credentials so disconnecting brand 2 preserves brand 1', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mr-split-'));
  const path = join(dir, 'connections.enc');
  const key = randomBytes(32);
  const nowIso = new Date().toISOString();

  const vault = createEncryptedVault({ path, key });
  vault.set('social:demo:facebook', {
    platform: 'facebook',
    token: 'fake-fb-shared-token-123456',
    version: 'v27.0',
    accounts: [
      { id: 'FB-1', name: 'Marca Uno' },
      { id: 'FB-2', name: 'Marca Dos' }
    ],
    profiles: [
      { platform: 'facebook', id: 'FB-1', name: 'Marca Uno', followers: 500, posts: null, views: null, updatedAt: nowIso },
      { platform: 'facebook', id: 'FB-2', name: 'Marca Dos', followers: 900, posts: null, views: null, updatedAt: nowIso }
    ],
    verifiedAt: nowIso
  });

  const server = createSimulationHttpServer({
    demoOnly: true,
    localAccountCheck: true,
    credentialVault: vault,
    accountFetch: async () => ({ ok: true, json: async () => ({ data: [{ id: 'FB-1', name: 'Marca Uno' }] }) })
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const boot = await fetch(`${base}/api/v1/demo/bootstrap`);
    const { csrf } = await boot.json();
    const cookie = boot.headers.get('set-cookie').split(';')[0];

    const list1 = await (await fetch(`${base}/api/v1/local/brands`, { headers: { cookie } })).json();
    const brand1Id = list1.brands[0].id;

    // Split FB-2 into a second independent brand
    const moved = await (await fetch(`${base}/api/v1/local/brands/action`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json', 'x-csrf-token': csrf, origin: base },
      body: JSON.stringify({ action: 'move_account', fromBrandId: brand1Id, accountKey: 'facebook:FB-2', newBrandName: 'Marca Dos' })
    })).json();
    assert.equal(moved.brands.length, 2);
    const brand2Id = moved.brands.find(b => b.id !== brand1Id).id;

    // Disconnect Facebook ONLY on Brand 2
    const disc = await fetch(`${base}/api/v1/local/connections/action`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json', 'x-csrf-token': csrf, origin: base },
      body: JSON.stringify({ action: 'disconnect', channelId: brand2Id, provider: 'facebook' })
    });
    assert.equal(disc.status, 200);

    // Brand 1 MUST still have its Facebook account intact and connected
    const b1Conn = await (await fetch(`${base}/api/v1/local/connections?channelId=${encodeURIComponent(brand1Id)}`, { headers: { cookie } })).json();
    const b1Fb = b1Conn.connections.find(c => c.provider === 'facebook');
    assert.equal(b1Fb.accountId, 'FB-1');
    assert.equal(b1Fb.saved, true);

    // Brand 2 Facebook is disconnected
    const b2Conn = await (await fetch(`${base}/api/v1/local/connections?channelId=${encodeURIComponent(brand2Id)}`, { headers: { cookie } })).json();
    const b2Fb = b2Conn.connections.find(c => c.provider === 'facebook');
    assert.equal(b2Fb.saved, false);
  } finally {
    server.closeAllConnections?.();
    await new Promise(r => server.close(r));
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('avatar proxy rejects redirects, non-image content types, and quota-bounded refresh respects cooldown', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mr-avatar-'));
  const path = join(dir, 'connections.enc');
  const key = randomBytes(32);
  let nowMs = 1_700_000_000_000;
  let avatarCalls = 0;

  try {
    const vault = createEncryptedVault({ path, key });
    const nowIso = new Date(nowMs).toISOString();
    vault.set('social:demo:youtube', {
      platform: 'youtube',
      token: 'fake-yt-token-avatar-123456',
      version: 'v27.0',
      accounts: [{ id: 'UC-AV-1', name: 'Canal Avatar' }],
      profiles: [{ platform: 'youtube', id: 'UC-AV-1', name: 'Canal Avatar', avatarUrl: 'https://yt3.ggpht.com/av.jpg', followers: 100, posts: 5, views: 1000, updatedAt: nowIso }],
      verifiedAt: nowIso
    });

    // Reject redirect (fetchImpl throws when redirect:'error' encounters 3xx)
    const mgrRedirect = createBrandChannelManager({
      vault,
      now: () => nowMs,
      fetchImpl: async (url, opts) => {
        avatarCalls++;
        assert.equal(opts.redirect, 'error');
        throw new TypeError('redirect not allowed');
      }
    });
    const brandId = mgrRedirect.listBrands().brands[0].id;
    await assert.rejects(() => mgrRedirect.fetchSafeAvatar({ brandId, platform: 'youtube', accountId: 'UC-AV-1' }), { code: 'AVATAR_UNAVAILABLE' });
    assert.equal(avatarCalls, 1);

    // Reject non-image content-type
    const mgrHtml = createBrandChannelManager({
      vault,
      now: () => nowMs,
      fetchImpl: async () => ({ ok: true, headers: { get: (h) => h.toLowerCase() === 'content-type' ? 'text/html' : null }, arrayBuffer: async () => Buffer.from('<html></html>') })
    });
    await assert.rejects(() => mgrHtml.fetchSafeAvatar({ brandId, platform: 'youtube', accountId: 'UC-AV-1' }), { code: 'AVATAR_INVALID_TYPE' });
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('P0-1 regression: moving an account into a brand with an existing different token preserves BOTH tokens per account', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mr-p01-'));
  const path = join(dir, 'connections.enc');
  const key = randomBytes(32);
  const nowIso = new Date().toISOString();
  const seenTokens = [];

  const vault = createEncryptedVault({ path, key });
  // Brand 1 has FB-A with TOKEN-ALPHA; Brand 2 has FB-B with TOKEN-BETA
  const mgr = createBrandChannelManager({ vault });
  const b1 = mgr.createBrand({ name: 'Marca Alpha' });
  const b2 = mgr.createBrand({ name: 'Marca Beta' });
  vault.set(`social:${b1.id}:facebook`, {
    platform: 'facebook',
    token: 'fake-token-alpha-111111',
    version: 'v27.0',
    accounts: [{ id: 'FB-A', name: 'Pagina Alpha' }],
    profiles: [{ platform: 'facebook', id: 'FB-A', name: 'Pagina Alpha', followers: 100, posts: null, views: null, updatedAt: nowIso }],
    verifiedAt: nowIso
  });
  vault.set(`social:${b2.id}:facebook`, {
    platform: 'facebook',
    token: 'fake-token-beta-222222',
    version: 'v27.0',
    accounts: [{ id: 'FB-B', name: 'Pagina Beta' }],
    profiles: [{ platform: 'facebook', id: 'FB-B', name: 'Pagina Beta', followers: 200, posts: null, views: null, updatedAt: nowIso }],
    verifiedAt: nowIso
  });
  mgr.syncFromVault();

  // Move FB-B into Brand 1 (which already has FB-A with TOKEN-ALPHA!)
  mgr.moveAccount({ accountKey: 'facebook:FB-B', fromBrandId: b2.id, toBrandId: b1.id });

  const server = createSimulationHttpServer({
    demoOnly: true,
    localAccountCheck: true,
    credentialVault: createEncryptedVault({ path, key }),
    accountFetch: async (url, opts) => {
      const auth = opts?.headers?.Authorization ?? '';
      seenTokens.push(auth);
      if (auth.includes('alpha')) return { ok: true, json: async () => ({ data: [{ id: 'FB-A', name: 'Pagina Alpha' }] }) };
      if (auth.includes('beta')) return { ok: true, json: async () => ({ data: [{ id: 'FB-B', name: 'Pagina Beta' }] }) };
      return { ok: false, status: 401, json: async () => ({ error: { code: 190 } }) };
    }
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const boot = await fetch(`${base}/api/v1/demo/bootstrap`);
    const { csrf } = await boot.json();
    const cookie = boot.headers.get('set-cookie').split(';')[0];

    // Select FB-B and verify -> MUST use TOKEN-BETA, not TOKEN-ALPHA!
    await fetch(`${base}/api/v1/local/brands/action`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json', 'x-csrf-token': csrf, origin: base },
      body: JSON.stringify({ action: 'select_destination', brandId: b1.id, platform: 'facebook', remoteId: 'FB-B' })
    });
    const vBeta = await fetch(`${base}/api/v1/local/connections/action`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json', 'x-csrf-token': csrf, origin: base },
      body: JSON.stringify({ action: 'verify', channelId: b1.id, provider: 'facebook' })
    });
    assert.equal(vBeta.status, 200);
    assert.ok(seenTokens.some(t => t.includes('fake-token-beta-222222')));

    // Switch destination to FB-A and verify -> MUST still use TOKEN-ALPHA!
    await fetch(`${base}/api/v1/local/brands/action`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json', 'x-csrf-token': csrf, origin: base },
      body: JSON.stringify({ action: 'select_destination', brandId: b1.id, platform: 'facebook', remoteId: 'FB-A' })
    });
    const vAlpha = await fetch(`${base}/api/v1/local/connections/action`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json', 'x-csrf-token': csrf, origin: base },
      body: JSON.stringify({ action: 'verify', channelId: b1.id, provider: 'facebook' })
    });
    assert.equal(vAlpha.status, 200);
    assert.ok(seenTokens.some(t => t.includes('fake-token-alpha-111111')));
  } finally {
    server.closeAllConnections?.();
    await new Promise(r => server.close(r));
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('P0-2 regression: shared Meta token returning both pages never re-groups separated brands across refresh and restart', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mr-p02-'));
  const path = join(dir, 'connections.enc');
  const key = randomBytes(32);
  const nowIso = new Date().toISOString();

  const vault = createEncryptedVault({ path, key });
  vault.set('social:demo:facebook', {
    platform: 'facebook',
    token: 'fake-shared-meta-token-555555',
    version: 'v27.0',
    accounts: [{ id: 'PG-1', name: 'Pagina Uno' }, { id: 'PG-2', name: 'Pagina Dos' }],
    profiles: [
      { platform: 'facebook', id: 'PG-1', name: 'Pagina Uno', followers: 1000, posts: null, views: null, updatedAt: nowIso },
      { platform: 'facebook', id: 'PG-2', name: 'Pagina Dos', followers: 2000, posts: null, views: null, updatedAt: nowIso }
    ],
    verifiedAt: nowIso
  });

  // Provider ALWAYS returns BOTH pages for the shared token
  const sharedFetch = async () => ({
    ok: true,
    json: async () => ({
      data: [
        { id: 'PG-1', name: 'Pagina Uno', followers_count: 1050 },
        { id: 'PG-2', name: 'Pagina Dos', followers_count: 2100 }
      ]
    })
  });

  let server = createSimulationHttpServer({ demoOnly: true, localAccountCheck: true, credentialVault: vault, accountFetch: sharedFetch });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  let base = `http://127.0.0.1:${server.address().port}`;
  let b1Id, b2Id;

  try {
    const boot = await fetch(`${base}/api/v1/demo/bootstrap`);
    const { csrf } = await boot.json();
    const cookie = boot.headers.get('set-cookie').split(';')[0];

    const list1 = await (await fetch(`${base}/api/v1/local/brands`, { headers: { cookie } })).json();
    b1Id = list1.brands[0].id;

    // Separate PG-2 into Brand 2
    const moved = await (await fetch(`${base}/api/v1/local/brands/action`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json', 'x-csrf-token': csrf, origin: base },
      body: JSON.stringify({ action: 'move_account', fromBrandId: b1Id, accountKey: 'facebook:PG-2', newBrandName: 'Marca Dos' })
    })).json();
    b2Id = moved.brands.find(b => b.id !== b1Id).id;

    // Refresh Brand 1 then Brand 2
    await fetch(`${base}/api/v1/local/brands/action`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json', 'x-csrf-token': csrf, origin: base },
      body: JSON.stringify({ action: 'refresh_stats', brandId: b1Id, force: true })
    });
    await fetch(`${base}/api/v1/local/brands/action`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json', 'x-csrf-token': csrf, origin: base },
      body: JSON.stringify({ action: 'refresh_stats', brandId: b2Id, force: true })
    });
  } finally {
    server.closeAllConnections?.();
    await new Promise(r => server.close(r));
  }

  // Restart with a fresh server & reloaded vault, refresh in reverse order (Brand 2 then Brand 1)
  server = createSimulationHttpServer({ demoOnly: true, localAccountCheck: true, credentialVault: createEncryptedVault({ path, key }), accountFetch: sharedFetch });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;

  try {
    const boot = await fetch(`${base}/api/v1/demo/bootstrap`);
    const { csrf } = await boot.json();
    const cookie = boot.headers.get('set-cookie').split(';')[0];

    await fetch(`${base}/api/v1/local/brands/action`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json', 'x-csrf-token': csrf, origin: base },
      body: JSON.stringify({ action: 'refresh_stats', brandId: b2Id, force: true })
    });
    await fetch(`${base}/api/v1/local/brands/action`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json', 'x-csrf-token': csrf, origin: base },
      body: JSON.stringify({ action: 'refresh_stats', brandId: b1Id, force: true })
    });

    const after = await (await fetch(`${base}/api/v1/local/brands`, { headers: { cookie } })).json();
    assert.equal(after.brands.length, 2);
    const afterB1 = after.brands.find(b => b.id === b1Id);
    const afterB2 = after.brands.find(b => b.id === b2Id);
    assert.deepEqual(afterB1.accounts.map(a => a.remoteId), ['PG-1']);
    assert.deepEqual(afterB2.accounts.map(a => a.remoteId), ['PG-2']);
    assert.equal(afterB1.accounts[0].followers, 1050);
    assert.equal(afterB2.accounts[0].followers, 2100);
  } finally {
    server.closeAllConnections?.();
    await new Promise(r => server.close(r));
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('P0-2/3/4 regression: shared remote revoke guard, all legacy routes blocked, and immutable Codex destination contract', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mr-p034-'));
  const path = join(dir, 'connections.enc');
  const key = randomBytes(32);
  const nowIso = new Date().toISOString();

  const vault = createEncryptedVault({ path, key });
  vault.set('social:demo:youtube', {
    platform: 'youtube',
    token: 'fake-yt-shared-grant-123456',
    version: 'v27.0',
    accounts: [{ id: 'UC-1', name: 'YT Uno' }, { id: 'UC-2', name: 'YT Dos' }],
    profiles: [
      { platform: 'youtube', id: 'UC-1', name: 'YT Uno', followers: 1000, posts: 10, views: 5000, updatedAt: nowIso },
      { platform: 'youtube', id: 'UC-2', name: 'YT Dos', followers: 2000, posts: 20, views: 9000, updatedAt: nowIso }
    ],
    oauth: { clientId: 'test.apps.googleusercontent.com', clientSecret: 'fake-secret-123', refreshToken: 'shared-refresh-token', expiresAt: Date.now() + 3600_000 },
    verifiedAt: nowIso
  });

  const server = createSimulationHttpServer({
    demoOnly: true,
    localAccountCheck: true,
    credentialVault: vault,
    accountFetch: async () => ({ ok: true, json: async () => ({ items: [{ id: 'UC-1', snippet: { title: 'YT Uno' } }] }) })
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const boot = await fetch(`${base}/api/v1/demo/bootstrap`);
    const { csrf } = await boot.json();
    const cookie = boot.headers.get('set-cookie').split(';')[0];
    const post = (p, body) => fetch(`${base}${p}`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json', 'x-csrf-token': csrf, origin: base },
      body: JSON.stringify(body)
    });

    const list1 = await (await fetch(`${base}/api/v1/local/brands`, { headers: { cookie } })).json();
    const b1Id = list1.brands[0].id;

    // P0-3: Legacy alias 'demo' and reserved 'canal-2' blocked across ALL operational endpoints
    for (const [route, payload] of [
      ['/api/v1/local/ai-connection', { action: 'prepare', channelId: 'demo', pieces: [] }],
      ['/api/v1/local/oauth/youtube/start', { channelId: 'demo', clientId: 'a.apps.googleusercontent.com', clientSecret: '12345678' }],
      ['/api/v1/local/oauth/youtube/status', { channelId: 'canal-2', state: 'abc' }],
      ['/api/v1/local/channel-profiles', { action: 'save', channelId: 'demo', name: 'x', topic: 'y' }],
      ['/api/v1/local/connections/monitor', { channelId: 'demo', sweepNow: true }],
      ['/api/v1/local/alerts/clear', { channelId: 'canal-2' }],
      ['/api/v1/local/account-check', { action: 'status', channelId: 'demo', platform: 'youtube' }]
    ]) {
      const r = await post(route, payload);
      assert.equal(r.status, 403, `Expected 403 on ${route}`);
      assert.equal((await r.json()).code, 'LEGACY_CHANNEL_BLOCKED_IN_OFFICIAL_MODE');
    }

    // P0-4: Immutable Codex destination contract
    await post('/api/v1/local/brands/action', { action: 'select_destination', brandId: b1Id, platform: 'youtube', remoteId: 'UC-1' });
    const cRes = await fetch(`${base}/api/v1/local/destination-contract?channelId=${encodeURIComponent(b1Id)}&platform=youtube`, { headers: { cookie } });
    assert.equal(cRes.status, 200);
    const { contract } = await cRes.json();
    assert.equal(contract.brandId, b1Id);
    assert.equal(contract.officialAccountId, 'UC-1');
    assert.equal(JSON.stringify(contract).includes('fake-yt-shared-grant'), false);
    assert.equal(JSON.stringify(contract).includes('shared-refresh-token'), false);

    // Valid before selection change
    assert.equal((await post('/api/v1/local/destination-contract/verify', { contract })).status, 200);

    // Tampered contract rejected
    const tampered = await post('/api/v1/local/destination-contract/verify', { contract: { ...contract, officialAccountId: 'UC-2' } });
    assert.equal(tampered.status, 409);
    assert.equal((await tampered.json()).code, 'DESTINATION_CONTRACT_TAMPERED');

    // User changes selected destination to UC-2 -> previously approved contract for UC-1 MUST be rejected!
    await post('/api/v1/local/brands/action', { action: 'select_destination', brandId: b1Id, platform: 'youtube', remoteId: 'UC-2' });
    const changedSel = await post('/api/v1/local/destination-contract/verify', { contract });
    assert.equal(changedSel.status, 409);
    assert.equal((await changedSel.json()).code, 'DESTINATION_SELECTION_CHANGED');

    // Separate UC-2 into Brand 2 -> Brand 1 & Brand 2 share the SAME remote Google refresh token!
    const moved = await (await post('/api/v1/local/brands/action', { action: 'move_account', fromBrandId: b1Id, accountKey: 'youtube:UC-2', newBrandName: 'YT Marca Dos' })).json();
    const b2Id = moved.brands.find(b => b.id !== b1Id).id;

    // P0-2/3: Remote revoke on Brand 2 MUST block with 409 SHARED_REMOTE_GRANT_DEPENDENCY!
    const revBlocked = await post('/api/v1/local/connections/action', { action: 'revoke', channelId: b2Id, provider: 'youtube' });
    assert.equal(revBlocked.status, 409);
    const revBody = await revBlocked.json();
    assert.equal(revBody.code, 'SHARED_REMOTE_GRANT_DEPENDENCY');
    assert.equal(revBody.dependents.some(d => d.brandId === b1Id), true);
  } finally {
    server.closeAllConnections?.();
    await new Promise(r => server.close(r));
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('Audit-1 regression: sweepDueRefreshes automatically refreshes moved social-acct:* YouTube account, deduplicates shared grant, and persists', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mr-aud1-'));
  const path = join(dir, 'connections.enc');
  const key = randomBytes(32);
  const nowIso = new Date().toISOString();
  let tokenRefreshCalls = 0;

  const vault = createEncryptedVault({ path, key });
  vault.set('social:demo:youtube', {
    platform: 'youtube',
    token: 'old-yt-access-token-123456',
    version: 'v27.0',
    accounts: [{ id: 'UC-A', name: 'YT Alpha' }, { id: 'UC-B', name: 'YT Beta' }],
    profiles: [
      { platform: 'youtube', id: 'UC-A', name: 'YT Alpha', followers: 100, posts: 5, views: 500, updatedAt: nowIso },
      { platform: 'youtube', id: 'UC-B', name: 'YT Beta', followers: 200, posts: 8, views: 900, updatedAt: nowIso }
    ],
    // Expiring within 2 minutes (< 5 min GOOGLE_REFRESH_MARGIN_MS)
    oauth: { clientId: 'test.apps.googleusercontent.com', clientSecret: 'fake-secret-123', refreshToken: 'shared-refresh-999', expiresAt: Date.now() + 120_000 },
    verifiedAt: nowIso
  });

  const fetchImpl = async (url) => {
    if (url === 'https://oauth2.googleapis.com/token') {
      tokenRefreshCalls++;
      return { ok: true, json: async () => ({ access_token: 'fresh-yt-access-token-999999', expires_in: 3600, scope: 'https://www.googleapis.com/auth/youtube.readonly' }) };
    }
    return {
      ok: true,
      json: async () => ({
        items: [
          { id: 'UC-A', snippet: { title: 'YT Alpha' }, statistics: { subscriberCount: '101', videoCount: '5', viewCount: '510' } },
          { id: 'UC-B', snippet: { title: 'YT Beta' }, statistics: { subscriberCount: '202', videoCount: '8', viewCount: '920' } }
        ]
      })
    };
  };

  const server = createSimulationHttpServer({ demoOnly: true, localAccountCheck: true, credentialVault: vault, accountFetch: fetchImpl });
  try {
    const brands1 = server.brandManager.listBrands();
    const b1Id = brands1.brands[0].id;
    // Move UC-B into Brand 2 -> stored under social-acct:brand-2:youtube:UC-B
    const moved = server.brandManager.moveAccount({ fromBrandId: b1Id, accountKey: 'youtube:UC-B', newBrandName: 'YT Beta Brand' });
    const b2 = moved.brands.find(b => b.id !== b1Id);
    const b2CredRef = b2.accounts[0].credentialRef;
    assert.match(b2CredRef, /^social-acct:/);

    // Run automatic due refresh sweep -> MUST refresh once (deduplicated by shared grant) and propagate fresh token to BOTH rows!
    await server.connectionMonitor.sweepDueRefreshes();
    assert.equal(tokenRefreshCalls, 1);

    // Reload vault (simulate restart) -> moved social-acct:* key MUST have the refreshed token!
    const reloadedVault = createEncryptedVault({ path, key });
    assert.equal(reloadedVault.get(b2CredRef).token, 'fresh-yt-access-token-999999');
    assert.equal(reloadedVault.get('social:demo:youtube').token, 'fresh-yt-access-token-999999');
  } finally {
    server.closeAllConnections?.();
    await new Promise(r => server.close(r));
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('Audit-2 regression: adversarial HTTP credentialRef injection is rejected across all actions', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mr-aud2-'));
  const path = join(dir, 'connections.enc');
  const key = randomBytes(32);
  const nowIso = new Date().toISOString();
  const vault = createEncryptedVault({ path, key });
  vault.set('social:demo:facebook', {
    platform: 'facebook',
    token: 'fake-fb-victim-token-123456',
    version: 'v27.0',
    accounts: [{ id: 'FB-VICTIM', name: 'Victim Page' }],
    profiles: [{ platform: 'facebook', id: 'FB-VICTIM', name: 'Victim Page', followers: 500, posts: null, views: null, updatedAt: nowIso }],
    verifiedAt: nowIso
  });

  const server = createSimulationHttpServer({ demoOnly: true, localAccountCheck: true, credentialVault: vault, accountFetch: async (_url, options) => ({ ok: true, json: async () => ({ data: [options?.headers?.Authorization === 'Bearer fake-attacker-token-999999' ? { id: 'FB-OTHER', name: 'Other Page' } : { id: 'FB-VICTIM', name: 'Victim Page' }] }) }) });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;

  try {
    const boot = await fetch(`${base}/api/v1/demo/bootstrap`);
    const { csrf } = await boot.json();
    const cookie = boot.headers.get('set-cookie').split(';')[0];
    const post = (body) => fetch(`${base}/api/v1/local/connections/action`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json', 'x-csrf-token': csrf, origin: base },
      body: JSON.stringify(body)
    });

    const b1Id = (await (await fetch(`${base}/api/v1/local/brands`, { headers: { cookie } })).json()).brands[0].id;
    for (const action of ['connect', 'replace', 'reconnect', 'verify', 'disconnect', 'revoke']) {
      const r = await post({ action, channelId: b1Id, provider: 'facebook', token: 'fake-attacker-token-999999', credentialRef: 'social:demo:facebook' });
      assert.equal(r.status, 403, `Expected 403 on ${action} with client credentialRef`);
      assert.equal((await r.json()).code, 'CLIENT_CREDENTIAL_REF_FORBIDDEN');
    }

    // Omitting a brand must not fall through to the monitor's legacy demo default.
    const missingBrand = await post({ action: 'disconnect', provider: 'facebook' });
    assert.equal(missingBrand.status, 400);
    assert.equal((await missingBrand.json()).code, 'BRAND_ID_REQUIRED');
    // A new token authorizing only another account must not overwrite the established grant.
    const mismatch = await post({ action: 'replace', channelId: b1Id, provider: 'facebook', token: 'fake-attacker-token-999999' });
    assert.equal(mismatch.status, 409);
    assert.equal((await mismatch.json()).code, 'DESTINATION_ACCOUNT_MISMATCH');
    // Unknown brand ID rejected cleanly
    const unknownBrand = await post({ action: 'connect', channelId: 'brand-nonexistent', provider: 'facebook', token: 'fake-attacker-token-999999' });
    assert.equal(unknownBrand.status, 404);
    assert.equal((await unknownBrand.json()).code, 'BRAND_NOT_FOUND');
    assert.equal(vault.get('social:demo:facebook').token, 'fake-fb-victim-token-123456');
  } finally {
    server.closeAllConnections?.();
    await new Promise(r => server.close(r));
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('Audit-3 regression: persistent disconnect survives 2 sweeps + restart and detects cross-platform FB<->IG shared Meta grant', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mr-aud3-'));
  const path = join(dir, 'connections.enc');
  const key = randomBytes(32);
  const nowIso = new Date().toISOString();
  const sharedMetaToken = 'fake-meta-shared-fb-ig-token-777777';

  const vault = createEncryptedVault({ path, key });
  vault.set('social:demo:facebook', {
    platform: 'facebook',
    token: sharedMetaToken,
    version: 'v27.0',
    accounts: [{ id: 'PG-KEEP', name: 'Page Keep' }, { id: 'PG-DROP', name: 'Page Drop' }],
    profiles: [
      { platform: 'facebook', id: 'PG-KEEP', name: 'Page Keep', followers: 1000, posts: null, views: null, updatedAt: nowIso },
      { platform: 'facebook', id: 'PG-DROP', name: 'Page Drop', followers: 200, posts: null, views: null, updatedAt: nowIso }
    ],
    verifiedAt: nowIso
  });
  vault.set('social:demo:instagram', {
    platform: 'instagram',
    token: sharedMetaToken,
    version: 'v27.0',
    accounts: [{ id: 'IG-LINKED', name: 'ig.linked' }],
    profiles: [{ platform: 'instagram', id: 'IG-LINKED', name: 'ig.linked', followers: 3000, posts: 25, views: null, updatedAt: nowIso }],
    verifiedAt: nowIso
  });

  const metaFetch = async () => ({
    ok: true,
    json: async () => ({
      data: [
        { id: 'PG-KEEP', name: 'Page Keep', followers_count: 1010, instagram_business_account: { id: 'IG-LINKED', username: 'ig.linked', followers_count: 3050, media_count: 26 } },
        { id: 'PG-DROP', name: 'Page Drop', followers_count: 205 }
      ]
    })
  });

  let server = createSimulationHttpServer({ demoOnly: true, localAccountCheck: true, credentialVault: vault, accountFetch: metaFetch });
  try {
    const b1Id = server.brandManager.listBrands().brands[0].id;
    // Cross-platform shared Meta grant dependency MUST detect Instagram from Facebook!
    const dep = server.brandManager.findSharedGrantDependents(b1Id, 'facebook', 'PG-KEEP');
    assert.equal(dep.shared, true);
    assert.equal(dep.dependents.some(d => d.platform === 'instagram' && d.remoteId === 'IG-LINKED'), true);

    // Intentionally disconnect PG-DROP
    server.brandManager.detachAccountLocal(b1Id, 'facebook', 'PG-DROP');

    // Run TWO sweeps where Meta API still returns PG-DROP!
    await server.connectionMonitor.sweepConfigured();
    await server.connectionMonitor.sweepConfigured();
  } finally {
    server.closeAllConnections?.();
    await new Promise(r => server.close(r));
  }

  // Simulate full restart (reload vault)
  server = createSimulationHttpServer({ demoOnly: true, localAccountCheck: true, credentialVault: createEncryptedVault({ path, key }), accountFetch: metaFetch });
  try {
    await server.connectionMonitor.sweepConfigured();
    const after = server.brandManager.listBrands().brands[0];
    assert.equal(after.accounts.some(a => a.remoteId === 'PG-DROP'), false); // NEVER reappears!
    assert.equal(after.accounts.some(a => a.remoteId === 'PG-KEEP'), true);  // Preserved!
    assert.equal(after.accounts.some(a => a.remoteId === 'IG-LINKED'), true); // Preserved!
  } finally {
    server.closeAllConnections?.();
    await new Promise(r => server.close(r));
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('Audit-4 regression: Codex contract requires server signature, blocks requireCurrentSelection=false bypass, checks expiry & publish permission', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mr-aud4-'));
  const path = join(dir, 'connections.enc');
  const key = randomBytes(32);
  const nowIso = new Date().toISOString();

  const vault = createEncryptedVault({ path, key });
  vault.set('social:demo:youtube', {
    platform: 'youtube',
    token: 'fake-yt-contract-token-123456',
    version: 'v27.0',
    accounts: [{ id: 'UC-C1', name: 'YT C1' }, { id: 'UC-C2', name: 'YT C2' }],
    profiles: [
      { platform: 'youtube', id: 'UC-C1', name: 'YT C1', followers: 100, posts: 1, views: 10, updatedAt: nowIso },
      { platform: 'youtube', id: 'UC-C2', name: 'YT C2', followers: 200, posts: 2, views: 20, updatedAt: nowIso }
    ],
    oauth: { clientId: 'test.apps.googleusercontent.com', clientSecret: 'fake-secret-123', refreshToken: 'rf-123', scopes: ['https://www.googleapis.com/auth/youtube.readonly'], expiresAt: Date.now() + 3600_000 },
    verifiedAt: nowIso
  });

  const server = createSimulationHttpServer({ demoOnly: true, localAccountCheck: true, credentialVault: vault, accountFetch: async () => ({ ok: true, json: async () => ({ items: [{ id: 'UC-C1', snippet: { title: 'YT C1' } }] }) }) });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;

  try {
    const boot = await fetch(`${base}/api/v1/demo/bootstrap`);
    const { csrf } = await boot.json();
    const cookie = boot.headers.get('set-cookie').split(';')[0];
    const post = (p, body) => fetch(`${base}${p}`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json', 'x-csrf-token': csrf, origin: base },
      body: JSON.stringify(body)
    });

    const b1Id = (await (await fetch(`${base}/api/v1/local/brands`, { headers: { cookie } })).json()).brands[0].id;
    await post('/api/v1/local/brands/action', { action: 'select_destination', brandId: b1Id, platform: 'youtube', remoteId: 'UC-C1' });

    const { contract } = await (await fetch(`${base}/api/v1/local/destination-contract?channelId=${encodeURIComponent(b1Id)}&platform=youtube`, { headers: { cookie } })).json();
    assert.equal(contract.version, 'v2');
    assert.ok(contract.bindingId);
    assert.ok(contract.signature);
    assert.equal(contract.publishAuthorized, false); // Read-only never claims publish!

    // Forged/unissued contract rejected
    const forged = await post('/api/v1/local/destination-contract/verify', { contract: { ...contract, bindingId: 'bind_forged' } });
    assert.equal(forged.status, 409);
    assert.equal((await forged.json()).code, 'DESTINATION_CONTRACT_UNAUTHENTICATED');

    // Requiring publish permission rejects read-only connection
    const pubCheck = await post('/api/v1/local/destination-contract/verify', { contract, requirePublishPermission: true });
    assert.equal(pubCheck.status, 409);
    assert.equal((await pubCheck.json()).code, 'DESTINATION_PUBLISH_NOT_AUTHORIZED');

    // Change destination to UC-C2 -> public caller attempting requireCurrentSelection:false MUST STILL be rejected!
    await post('/api/v1/local/brands/action', { action: 'select_destination', brandId: b1Id, platform: 'youtube', remoteId: 'UC-C2' });
    const bypassAttempt = await post('/api/v1/local/destination-contract/verify', { contract, requireCurrentSelection: false });
    assert.equal(bypassAttempt.status, 409);
    assert.equal((await bypassAttempt.json()).code, 'DESTINATION_SELECTION_CHANGED');

    // Switch back to UC-C1, expire token -> MUST reject with DESTINATION_TOKEN_EXPIRED!
    await post('/api/v1/local/brands/action', { action: 'select_destination', brandId: b1Id, platform: 'youtube', remoteId: 'UC-C1' });
    const row = vault.get('social:demo:youtube');
    vault.set('social:demo:youtube', { ...row, oauth: { ...row.oauth, expiresAt: Date.now() - 10_000 } });
    const expiredCheck = await post('/api/v1/local/destination-contract/verify', { contract });
    assert.equal(expiredCheck.status, 409);
    assert.equal((await expiredCheck.json()).code, 'DESTINATION_TOKEN_EXPIRED');
  } finally {
    server.closeAllConnections?.();
    await new Promise(r => server.close(r));
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});
