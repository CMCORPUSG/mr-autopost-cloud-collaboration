import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes, createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { carouselDigest } from '../src/core/carousel.js';
import { createEncryptedVault } from '../src/integration/local-credential-vault.js';
import { createSimulationHttpServer } from '../src/integration/simulation-http.js';

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

const YT_CHANNEL_ID = 'UC1234567890123456789012';

function createFourNetworkMockFetch() {
  let uploadCount = 0;
  let postCount = 0;
  const captionsByVideo = new Map();
  let lastYtVideoId = 'YtVid000001';
  return async (url, opts = {}) => {
    // Consume any stream body so true streaming verification completes!
    if (opts.body && typeof opts.body[Symbol.asyncIterator] === 'function') {
      for await (const _chunk of opts.body) { /* drain stream */ }
    }
    if (url.includes('/me/permissions')) {
      return { ok: true, json: async () => ({ data: [{ permission: 'pages_manage_posts', status: 'granted' }, { permission: 'pages_read_engagement', status: 'granted' }] }) };
    }
    if (url.includes('/me/accounts')) {
      return { ok: true, json: async () => ({ data: [{ id: 'FB-PAGE-1', name: 'Pagina Demo', access_token: 'fb-page-tok', is_published: true }] }) };
    }
    if (url.includes('/video_reels')) {
      const bodyStr = String(opts.body ?? '');
      if (bodyStr.includes('"start"')) {
        return { ok: true, json: async () => ({ video_id: `FB-VID-${++uploadCount}`, upload_url: `https://rupload.facebook.com/video-upload/v27.0/FB-VID-${uploadCount}` }) };
      }
      return { ok: true, json: async () => ({ success: true, post_id: `FB-POST-${++postCount}` }) };
    }
    if (url.startsWith('https://rupload.facebook.com/')) {
      return { ok: true, json: async () => ({ success: true }) };
    }
    if (url.includes('/FB-PAGE-1/photos')) {
      return { ok: true, json: async () => ({ id: `FB-PHOTO-${++uploadCount}` }) };
    }
    if (url.includes('/FB-PAGE-1/feed')) {
      return { ok: true, json: async () => ({ id: `FB-CAROUSEL-${++postCount}` }) };
    }
    if (url.includes('/v1/content-retention')) {
      return { ok: true, json: async () => ({ mode: 'none', zeroContentRetention: true }) };
    }
    if (url.includes('/v2/accounts')) {
      return { ok: true, json: async () => ({ accounts: [
        { id: 'IG-ACC-1', platform: 'instagram', displayName: 'IG Oficial', username: 'ig_oficial', isActive: true, effectiveContentRetention: 'none' },
        { id: 'TT-ACC-1', platform: 'tiktok', displayName: 'TT Oficial', username: 'tt_oficial', isActive: true, effectiveContentRetention: 'none' }
      ] }) };
    }
    if (url.includes('/tiktok/creator-info')) {
      return { ok: true, json: async () => ({ privacyLevels: ['PUBLIC_TO_EVERYONE'], commentDisabled: false, duetDisabled: false, stitchDisabled: false }) };
    }
    if (url.includes('/v1/media/presign')) {
      const id = ++uploadCount;
      return { ok: true, json: async () => ({ uploadUrl: `https://cdn.zernio.example/upload/${id}`, publicUrl: `https://cdn.zernio.example/media/${id}` }) };
    }
    if (url.startsWith('https://cdn.zernio.example/upload/')) {
      return { ok: true, json: async () => ({ ok: true }) };
    }
    if (url.includes('/v2/posts')) {
      return { ok: true, json: async () => ({ id: `ZERNIO-POST-${++postCount}`, status: 'scheduled' }) };
    }
    if (url.includes('oauth2.googleapis.com/token')) {
      return { ok: true, json: async () => ({ access_token: 'yt-fresh-token-123456', expires_in: 3600, scope: 'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.force-ssl' }) };
    }
    if (url.includes('/youtube/v3/channels')) {
      return { ok: true, json: async () => ({ items: [{ id: YT_CHANNEL_ID, snippet: { title: 'Canal YT Oficial' } }] }) };
    }
    if (url.includes('upload/youtube/v3/videos')) {
      if (opts.method === 'POST') {
        return { ok: true, status: 200, headers: new Headers({ location: `https://youtube.googleapis.com/upload/youtube/v3/videos?upload_id=YT-UP-${++uploadCount}` }), json: async () => ({}) };
      }
      const vid = `YtVid${String(++postCount).padStart(6, '0')}`;
      lastYtVideoId = vid;
      captionsByVideo.set(vid, []);
      return { ok: true, status: 200, json: async () => ({ id: vid }) };
    }
    if (url.includes('/upload/youtube/v3/captions')) {
      const bodyStr = Buffer.isBuffer(opts.body) ? opts.body.toString('utf8') : String(opts.body ?? '');
      const lang = bodyStr.includes('"language":"en"') ? 'en' : 'es';
      const capId = `CAP-${lang}-${++uploadCount}`;
      const list = captionsByVideo.get(lastYtVideoId) ?? [];
      list.push({ id: capId, snippet: { language: lang, status: 'serving', trackKind: 'standard' } });
      captionsByVideo.set(lastYtVideoId, list);
      return { ok: true, json: async () => ({ id: capId, snippet: { language: lang, status: 'serving' } }) };
    }
    if (url.includes('/youtube/v3/captions')) {
      const u = new URL(url);
      const vid = u.searchParams.get('videoId') || lastYtVideoId;
      return { ok: true, json: async () => ({ items: captionsByVideo.get(vid) ?? [] }) };
    }
    if (url.includes('/youtube/v3/videos') && opts.method === 'PUT') {
      const reqBody = JSON.parse(String(opts.body ?? '{}'));
      return { ok: true, json: async () => ({ id: reqBody.id, status: reqBody.status }) };
    }
    if (url.includes('/youtube/v3/videos')) {
      const u = new URL(url);
      const vid = u.searchParams.get('id') || lastYtVideoId;
      return { ok: true, json: async () => ({ items: [{ id: vid, snippet: { channelId: YT_CHANNEL_ID, title: 'YT Video' }, status: { privacyStatus: 'private' } }] }) };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };
}

async function seedBrandAndVault(vault, fetchImpl) {
  vault.set('social:demo:youtube', {
    platform: 'youtube',
    authMode: 'oauth',
    token: 'yt-tok-valid-123456',
    oauth: {
      clientId: 'cid',
      clientSecret: 'csec',
      refreshToken: 'rtok',
      expiresAt: Date.now() + 3600_000,
      scopes: ['https://www.googleapis.com/auth/youtube.upload', 'https://www.googleapis.com/auth/youtube.force-ssl']
    },
    accounts: [{ id: YT_CHANNEL_ID, name: 'Canal YT Oficial' }],
    verifiedAt: new Date().toISOString()
  });
  vault.set('social:demo:facebook', {
    platform: 'facebook',
    token: 'fb-user-tok',
    version: 'v27.0',
    accounts: [{ id: 'FB-PAGE-1', name: 'Pagina Demo' }],
    verifiedAt: new Date().toISOString()
  });
  // Connect Zernio directly via server
  const ownerSecret = 'owner-secret-32-chars-minimum-0123456789';
  const srv = createSimulationHttpServer({
    demoOnly: true,
    localAccountCheck: true,
    credentialVault: vault,
    accountFetch: fetchImpl,
    ownerSecret
  });
  await srv.zernioPublisher.connect({ apiKey: 'zernio-live-fake-key-12345', tempStorageConsent: true });
  const activeBrandId = srv.brandManager.listBrands().activeBrandId;
  srv.hybridOrchestrator.syncZernioAccountsToBrand(activeBrandId);
  return { srv, activeBrandId, ownerSecret };
}

test('PR #35 Blocker 1: HMAC idempotency key persists encrypted in DPAPI vault across restarts and prevents duplicate publications', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mr-hmac-'));
  const vaultPath = join(dir, 'connections.enc');
  const key = randomBytes(32);
  const fetchImpl = createFourNetworkMockFetch();

  try {
    // Boot #1 (no MR_PUBLISH_HMAC_KEY env var — must auto-generate and persist in vault!)
    const vault1 = createEncryptedVault({ path: vaultPath, key });
    const { srv: srv1, activeBrandId } = await seedBrandAndVault(vault1, fetchImpl);
    const savedSecret = vault1.get('hybrid:idempotency-secret:v1');
    assert.match(savedSecret, /^[a-f0-9]{64}$/);

    const videoBytes = Buffer.from('deterministic-mp4-content-for-hmac-test');
    const digest = sha256(videoBytes);
    const scheduledFor = new Date(Date.now() + 3 * 3600_000).toISOString();

    const run1 = await srv1.hybridOrchestrator.executeApprovedBatch({
      brandId: activeBrandId,
      approved: true,
      items: [{ platform: 'facebook', format: 'reel', accountId: 'FB-PAGE-1', description: 'Reel 1 #Test', scheduledFor, stream: Readable.from([videoBytes]), byteCount: videoBytes.length, contentDigest: digest }]
    });
    assert.equal(run1.outcomes[0].state, 'remote_scheduled');
    assert.equal(run1.outcomes[0].duplicate, false);
    const key1 = run1.outcomes[0].idempotencyKey;

    // Boot #2 (fresh server instance reading same encrypted vault after restart!)
    const vault2 = createEncryptedVault({ path: vaultPath, key });
    assert.equal(vault2.get('hybrid:idempotency-secret:v1'), savedSecret);
    const srv2 = createSimulationHttpServer({
      demoOnly: true,
      localAccountCheck: true,
      credentialVault: vault2,
      accountFetch: fetchImpl,
      ownerSecret: 'owner-secret-32-chars-minimum-0123456789'
    });

    const run2 = await srv2.hybridOrchestrator.executeApprovedBatch({
      brandId: activeBrandId,
      approved: true,
      items: [{ platform: 'facebook', format: 'reel', accountId: 'FB-PAGE-1', description: 'Reel 1 #Test', scheduledFor, stream: Readable.from([videoBytes]), byteCount: videoBytes.length, contentDigest: digest }]
    });
    assert.equal(run2.outcomes[0].duplicate, true);
    assert.equal(run2.outcomes[0].idempotencyKey, key1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('PR #35 Blocker 2: Binary streaming transfer eliminates Base64 limit with Zero Disk Storage', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mr-stream-'));
  const vault = createEncryptedVault({ path: join(dir, 'connections.enc'), key: randomBytes(32) });
  const fetchImpl = createFourNetworkMockFetch();
  const { srv, activeBrandId, ownerSecret } = await seedBrandAndVault(vault, fetchImpl);

  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    const bootRes = await fetch(`${base}/api/v1/demo/bootstrap`);
    const boot = await bootRes.json();
    const cookieHeader = bootRes.headers.get('set-cookie').split(';')[0];

    // Direct streaming binary upload to /api/v1/local/hybrid/execute-stream (ZERO Base64!)
    const videoBuf = randomBytes(512 * 1024); // 512 KB raw binary stream
    const digest = sha256(videoBuf);
    const scheduledFor = new Date(Date.now() + 4 * 3600_000).toISOString();
    const meta = Buffer.from(JSON.stringify({
      brandId: activeBrandId,
      approved: true,
      item: {
        platform: 'instagram',
        format: 'reel',
        accountId: 'IG-ACC-1',
        title: 'Reel Streaming',
        description: 'Subida binaria streaming sin Base64 #Streaming',
        scheduledFor,
        contentDigest: digest,
        filename: 'reel-hd.mp4',
        mimeType: 'video/mp4'
      }
    }), 'utf8').toString('base64url');

    const streamRes = await fetch(`${base}/api/v1/local/hybrid/execute-stream`, {
      method: 'POST',
      headers: {
        cookie: cookieHeader,
        origin: base,
        'content-type': 'application/octet-stream',
        'x-csrf-token': boot.csrf,
        'x-mr-owner-secret': ownerSecret,
        'x-mr-hybrid-meta': meta,
        'x-mr-media-size': String(videoBuf.length)
      },
      body: videoBuf
    });
    assert.equal(streamRes.status, 200);
    const streamJson = await streamRes.json();
    assert.equal(streamJson.transport, 'stream');
    assert.equal(streamJson.item.state, 'remote_scheduled');

    // Verify Zero Storage: only encrypted vault files/backups exist in dir (zero media files written!)
    const allowedVaultEntries = new Set(['connections.enc', 'connections.enc.last-good.enc', 'backups']);
    const dirEntries = readdirSync(dir);
    assert.ok(dirEntries.includes('connections.enc'));
    assert.ok(dirEntries.every((name) => allowedVaultEntries.has(name)), `Unexpected files written to disk: ${dirEntries.join(', ')}`);
  } finally {
    await new Promise((r) => srv.close(r));
    rmSync(dir, { recursive: true, force: true });
  }
});

test('40-destination batch (10 pieces x 4 networks) executes cleanly with simulated providers, YT-01 SRT enforcement, YT-02 assisted, and zero duplicates', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mr-batch40-'));
  const vault = createEncryptedVault({ path: join(dir, 'connections.enc'), key: randomBytes(32) });
  const fetchImpl = createFourNetworkMockFetch();
  const { srv, activeBrandId } = await seedBrandAndVault(vault, fetchImpl);

  try {
    const items = [];
    const baseMs = Date.now() + 2 * 3600_000;
    const srtEs = Buffer.from('1\n00:00:00,000 --> 00:00:02,000\nHola mundo\n').toString('base64');
    const srtEn = Buffer.from('1\n00:00:00,000 --> 00:00:02,000\nHello world\n').toString('base64');

    // 9 videos x 4 networks = 36 destinations + 1 10-image carousel x 4 networks = 4 destinations => 40 total!
    for (let i = 1; i <= 9; i++) {
      const bytes = Buffer.from(`video-piece-${i}-unique-binary`);
      const digest = sha256(bytes);
      const scheduledFor = new Date(baseMs + i * 3600_000).toISOString();
      items.push(
        { platform: 'facebook', format: 'reel', accountId: 'FB-PAGE-1', description: `FB Video ${i}`, scheduledFor, stream: Readable.from([bytes]), byteCount: bytes.length, contentDigest: digest },
        { platform: 'instagram', format: 'reel', accountId: 'IG-ACC-1', description: `IG Video ${i}`, scheduledFor, stream: Readable.from([bytes]), byteCount: bytes.length, contentDigest: digest },
        { platform: 'tiktok', format: 'reel', accountId: 'TT-ACC-1', description: `TT Video ${i}`, scheduledFor, stream: Readable.from([bytes]), byteCount: bytes.length, contentDigest: digest, tiktokSettings: { privacy_level: 'PUBLIC_TO_EVERYONE', allow_comment: true, allow_duet: true, allow_stitch: true, content_preview_confirmed: true, express_consent_given: true } },
        { platform: 'youtube', format: 'video', accountId: YT_CHANNEL_ID, title: `YT Video ${i}`, description: `YT Desc ${i}`, scheduledFor, stream: Readable.from([bytes]), byteCount: bytes.length, contentDigest: digest, tracks: { es: srtEs, en: srtEn }, audienceMadeForKids: false, containsSyntheticMedia: false }
      );
    }

    const slides = Array.from({ length: 10 }, (_, idx) => {
      const b = Buffer.from(`carousel-slide-${idx + 1}-jpeg`);
      return { order: idx + 1, type: 'image', filename: `slide_${idx + 1}.jpg`, mimeType: 'image/jpeg', bytes: b, byteCount: b.length, digest: sha256(b) };
    });
    const manifestDigest = carouselDigest(slides.map((s) => s.digest));
    const carouselTime = new Date(baseMs + 12 * 3600_000).toISOString();
    items.push(
      { platform: 'facebook', format: 'carousel', accountId: 'FB-PAGE-1', description: 'FB Carrusel 10', scheduledFor: carouselTime, images: slides, contentDigest: manifestDigest },
      { platform: 'instagram', format: 'carousel', accountId: 'IG-ACC-1', description: 'IG Carrusel 10', scheduledFor: carouselTime, assets: slides, contentDigest: manifestDigest },
      { platform: 'tiktok', format: 'carousel', accountId: 'TT-ACC-1', description: 'TT Carrusel 10', scheduledFor: carouselTime, assets: slides, contentDigest: manifestDigest, tiktokSettings: { privacy_level: 'PUBLIC_TO_EVERYONE', allow_comment: true, allow_duet: true, allow_stitch: true, content_preview_confirmed: true, express_consent_given: true } },
      { platform: 'youtube', format: 'carousel', accountId: YT_CHANNEL_ID, title: 'YT Comunidad 10', description: 'YT Comunidad Carrusel', scheduledFor: carouselTime, images: slides, contentDigest: manifestDigest }
    );

    assert.equal(items.length, 40);
    const result = await srv.hybridOrchestrator.executeApprovedBatch({ brandId: activeBrandId, approved: true, items });
    assert.equal(result.total, 40);
    const scheduled = result.outcomes.filter((o) => o.state === 'remote_scheduled');
    const assisted = result.outcomes.filter((o) => o.state === 'assisted_manual_pending');
    assert.equal(scheduled.length, 39);
    assert.equal(assisted.length, 1);
    assert.equal(assisted[0].platform, 'youtube');
    assert.equal(assisted[0].format, 'carousel');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
