import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { verifyLocalAccount } from '../src/integration/local-account-check.js';
import { createEncryptedVault } from '../src/integration/local-credential-vault.js';
import { createBrandChannelManager, isAllowedAvatarUrl } from '../src/integration/brand-channel-manager.js';
import { createConnectionMonitor } from '../src/integration/connection-monitor.js';
import { createSimulationHttpServer } from '../src/integration/simulation-http.js';

test('verifyLocalAccount with includeProfile extracts real YouTube, Facebook, and Instagram metrics without fake zeros', async () => {
  const yt = await verifyLocalAccount({ platform: 'youtube', token: 'fake-yt-token-123456', includeProfile: true }, async (url) => {
    assert.match(url, /part=id%2Csnippet%2Cstatistics/);
    return {
      ok: true,
      json: async () => ({
        items: [{
          id: 'UC-REAL-1',
          snippet: {
            title: 'Canal Editorial Real',
            customUrl: '@canaleditorial',
            thumbnails: { high: { url: 'https://yt3.ggpht.com/avatar-high.jpg' } }
          },
          statistics: { subscriberCount: '12450', videoCount: '87', viewCount: '954321' }
        }]
      })
    };
  });
  assert.equal(yt.profiles[0].followers, 12450);
  assert.equal(yt.profiles[0].posts, 87);
  assert.equal(yt.profiles[0].views, 954321);
  assert.equal(yt.profiles[0].username, '@canaleditorial');
  assert.equal(yt.profiles[0].avatarUrl, 'https://yt3.ggpht.com/avatar-high.jpg');

  const ig = await verifyLocalAccount({ platform: 'instagram', token: 'fake-meta-token-123456', includeProfile: true }, async () => ({
    ok: true,
    json: async () => ({
      data: [{
        id: 'PG-1',
        name: 'Pagina Real',
        instagram_business_account: {
          id: 'IG-1',
          username: 'marca.real',
          name: 'Marca Real IG',
          profile_picture_url: 'https://scontent.cdninstagram.com/pic.jpg',
          followers_count: 5400,
          media_count: 142
        }
      }]
    })
  }));
  assert.equal(ig.profiles[0].followers, 5400);
  assert.equal(ig.profiles[0].posts, 142);
  assert.equal(ig.profiles[0].views, null); // Never fake 0!
  assert.equal(ig.profiles[0].username, '@marca.real');
});

test('auto-migrates existing social:demo:* vault credentials into first real brand prioritizing YouTube identity', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mr-brand-'));
  const path = join(dir, 'connections.enc');
  const key = randomBytes(32);

  try {
    const vault = createEncryptedVault({ path, key });
    const nowIso = '2026-12-07T18:00:00.000Z';
    vault.set('social:demo:facebook', {
      platform: 'facebook',
      token: 'fake-fb-token-123456',
      version: 'v27.0',
      accounts: [{ id: 'FB-1', name: 'Marca FB' }],
      profiles: [{ platform: 'facebook', id: 'FB-1', name: 'Marca FB', username: '@marcafb', avatarUrl: 'https://graph.facebook.com/fb.jpg', followers: 2000, posts: null, views: null, updatedAt: nowIso }],
      verifiedAt: nowIso
    });
    vault.set('social:demo:instagram', {
      platform: 'instagram',
      token: 'fake-ig-token-123456',
      version: 'v27.0',
      accounts: [{ id: 'IG-1', name: 'marca.ig' }],
      profiles: [{ platform: 'instagram', id: 'IG-1', name: 'Marca IG', username: '@marca.ig', avatarUrl: 'https://scontent.cdninstagram.com/ig.jpg', followers: 3500, posts: 45, views: null, updatedAt: nowIso }],
      verifiedAt: nowIso
    });
    vault.set('social:demo:youtube', {
      platform: 'youtube',
      token: 'fake-yt-token-123456',
      version: 'v27.0',
      accounts: [{ id: 'YT-1', name: 'Marca Principal YT' }],
      profiles: [{ platform: 'youtube', id: 'YT-1', name: 'Marca Principal YT', username: '@marcaprincipal', avatarUrl: 'https://yt3.ggpht.com/yt.jpg', followers: 10000, posts: 120, views: 500000, updatedAt: nowIso }],
      verifiedAt: nowIso
    });

    const mgr = createBrandChannelManager({ vault });
    const res = mgr.listBrands();
    assert.equal(res.migratedFromDemo, true);
    assert.equal(res.brands.length, 1);
    const brand = res.brands[0];
    assert.equal(brand.name, 'Marca Principal YT'); // YouTube prioritized!
    assert.equal(brand.primaryPlatform, 'youtube');
    assert.equal(brand.accounts.length, 3);
    assert.equal(brand.totals.followers, 15500);
    assert.equal(brand.totals.posts, 165);
    assert.equal(brand.totals.views, 500000);
    // Original credentials untouched in vault
    assert.equal(vault.get('social:demo:facebook').token, 'fake-fb-token-123456');
    assert.equal(vault.get('social:demo:youtube').token, 'fake-yt-token-123456');

    // Moving an account splits it cleanly into a separate brand
    const moved = mgr.moveAccount({ accountKey: 'instagram:IG-1', fromBrandId: brand.id, newBrandName: 'Segunda Marca' });
    assert.equal(moved.brands.length, 2);
    assert.equal(moved.brands[0].accounts.length, 2);
    assert.equal(moved.brands[1].accounts.length, 1);
    assert.equal(moved.brands[1].name, 'Segunda Marca');

    // Cannot delete non-empty brand
    assert.throws(() => mgr.deleteBrand(moved.brands[1].id), { code: 'BRAND_HAS_ACCOUNTS' });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('real audience growth is N/D (null) with 1 point and computes real delta/percent with >=2 points', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mr-growth-'));
  const path = join(dir, 'connections.enc');
  const key = randomBytes(32);
  let nowMs = 1_700_000_000_000;

  try {
    const vault = createEncryptedVault({ path, key });
    const mgr = createBrandChannelManager({ vault, now: () => nowMs });
    mgr.registerConnectionProfile({
      channelId: 'demo',
      platform: 'youtube',
      profiles: [{ platform: 'youtube', id: 'YT-9', name: 'Canal Real', followers: 1000, posts: 10, views: 5000, updatedAt: new Date(nowMs).toISOString() }]
    });
    assert.equal(mgr.listBrands().brands[0].accounts[0].growth, null);

    nowMs += 86400_000;
    mgr.registerConnectionProfile({
      channelId: 'demo',
      platform: 'youtube',
      profiles: [{ platform: 'youtube', id: 'YT-9', name: 'Canal Real', followers: 1250, posts: 11, views: 6400, updatedAt: new Date(nowMs).toISOString() }]
    });
    const growth = mgr.listBrands().brands[0].accounts[0].growth;
    assert.equal(growth.delta, 250);
    assert.equal(growth.percent, 25);
    assert.equal(growth.points, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('avatar proxy URL allowlist accepts official HTTPS CDNs and rejects arbitrary hosts or HTTP', () => {
  assert.equal(isAllowedAvatarUrl('https://yt3.ggpht.com/abc123'), true);
  assert.equal(isAllowedAvatarUrl('https://scontent-mia3-1.cdninstagram.com/pic.jpg'), true);
  assert.equal(isAllowedAvatarUrl('https://scontent.xx.fbcdn.net/v/pic.png'), true);
  assert.equal(isAllowedAvatarUrl('http://yt3.ggpht.com/insecure'), false);
  assert.equal(isAllowedAvatarUrl('https://evil.example.com/avatar.jpg'), false);
  assert.equal(isAllowedAvatarUrl('javascript:alert(1)'), false);
});

test('HTTP /api/v1/local/brands, /brands/action, and /profile-avatar work end-to-end with migrated vault credentials', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mr-brand-http-'));
  const path = join(dir, 'connections.enc');
  const key = randomBytes(32);
  const vault = createEncryptedVault({ path, key });
  const nowIso = new Date().toISOString();
  vault.set('social:demo:youtube', {
    platform: 'youtube',
    token: 'fake-yt-token-999999',
    version: 'v27.0',
    accounts: [{ id: 'UC-HTTP-1', name: 'Canal HTTP Real' }],
    profiles: [{ platform: 'youtube', id: 'UC-HTTP-1', name: 'Canal HTTP Real', username: '@canalhttp', avatarUrl: 'https://yt3.ggpht.com/photo.jpg', followers: 4200, posts: 33, views: 88000, updatedAt: nowIso }],
    verifiedAt: nowIso
  });

  const pngBytes = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const fetchImpl = async (url) => {
    if (url.startsWith('https://yt3.ggpht.com/')) {
      return { ok: true, headers: { get: () => 'image/png' }, arrayBuffer: async () => pngBytes.buffer };
    }
    return {
      ok: true,
      json: async () => ({
        items: [{
          id: 'UC-HTTP-1',
          snippet: { title: 'Canal HTTP Real', customUrl: '@canalhttp', thumbnails: { high: { url: 'https://yt3.ggpht.com/photo.jpg' } } },
          statistics: { subscriberCount: '4300', videoCount: '34', viewCount: '90000' }
        }]
      })
    };
  };

  const server = createSimulationHttpServer({ demoOnly: true, localAccountCheck: true, credentialVault: vault, accountFetch: fetchImpl });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const boot = await fetch(`${base}/api/v1/demo/bootstrap`);
    const { csrf } = await boot.json();
    const cookie = boot.headers.get('set-cookie').split(';')[0];

    const brandsRes = await fetch(`${base}/api/v1/local/brands`, { headers: { cookie } });
    assert.equal(brandsRes.status, 200);
    const brandsBody = await brandsRes.json();
    assert.equal(brandsBody.officialMode, true);
    assert.equal(brandsBody.brands.length, 1);
    const brandId = brandsBody.brands[0].id;
    assert.equal(brandsBody.brands[0].name, 'Canal HTTP Real');

    // Transparent migrated connection lookup under real brandId
    const connRes = await fetch(`${base}/api/v1/local/connections?channelId=${encodeURIComponent(brandId)}`, { headers: { cookie } });
    assert.equal(connRes.status, 200);
    const ytConn = (await connRes.json()).connections.find(c => c.provider === 'youtube');
    assert.equal(ytConn.saved, true);
    assert.equal(ytConn.accountName, 'Canal HTTP Real');

    // Avatar proxy returns image/png from same origin
    const avRes = await fetch(`${base}${brandsBody.brands[0].avatarProxyUrl}`, { headers: { cookie } });
    assert.equal(avRes.status, 200);
    assert.equal(avRes.headers.get('content-type'), 'image/png');

    // Refresh real stats updates follower count to 4300
    const refRes = await fetch(`${base}/api/v1/local/brands/action`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json', 'x-csrf-token': csrf, origin: base },
      body: JSON.stringify({ action: 'refresh_stats', brandId })
    });
    assert.equal(refRes.status, 200);
    const refBody = await refRes.json();
    assert.equal(refBody.brand.totals.followers, 4300);
  } finally {
    await new Promise(r => server.close(r));
    rmSync(dir, { recursive: true, force: true });
  }
});
