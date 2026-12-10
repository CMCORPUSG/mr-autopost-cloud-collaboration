import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes, createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { carouselDigest } from '../src/core/carousel.js';
import { createEncryptedVault } from '../src/integration/local-credential-vault.js';
import { createFacebookPublisher } from '../src/integration/facebook-publisher.js';
import { createZernioPublisher } from '../src/integration/zernio-publisher.js';
import { createYoutubePublisher } from '../src/integration/youtube-publisher.js';
import { createHybridOrchestrator } from '../src/integration/hybrid-orchestrator.js';
import { createBrandChannelManager } from '../src/integration/brand-channel-manager.js';
import { createSimulationHttpServer } from '../src/integration/simulation-http.js';

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

test('Facebook native Meta Graph v27.0: preflight, Reel scheduling, 10-image carousel manifest, and remote observe', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mr-fb-'));
  const path = join(dir, 'connections.enc');
  const key = randomBytes(32);
  const vault = createEncryptedVault({ path, key });
  vault.set('social:demo:facebook', {
    platform: 'facebook',
    token: 'fake-meta-user-token-123456',
    version: 'v27.0',
    accounts: [{ id: 'PAGE-99', name: 'Pagina Real' }],
    verifiedAt: new Date().toISOString()
  });

  let perms = ['pages_manage_posts', 'pages_read_engagement', 'pages_show_list'];
  let pagePublished = true;
  let photoUploads = 0;

  const fetchImpl = async (url, opts) => {
    if (url.includes('/me/permissions')) {
      return { ok: true, json: async () => ({ data: perms.map(p => ({ permission: p, status: 'granted' })) }) };
    }
    if (url.includes('/me/accounts')) {
      return { ok: true, json: async () => ({ data: [{ id: 'PAGE-99', name: 'Pagina Real', access_token: 'fake-page-token-secret', is_published: pagePublished }] }) };
    }
    if (url.includes('/video_reels')) {
      const bodyStr = String(opts.body ?? '');
      if (bodyStr.includes('"start"')) {
        return { ok: true, json: async () => ({ video_id: 'VID-REEL-1', upload_url: 'https://rupload.facebook.com/video-upload/v27.0/VID-REEL-1' }) };
      }
      return { ok: true, json: async () => ({ success: true, post_id: 'POST-REEL-1' }) };
    }
    if (url.startsWith('https://rupload.facebook.com/')) {
      return { ok: true, json: async () => ({ success: true }) };
    }
    if (url.includes('/PAGE-99/photos')) {
      photoUploads++;
      return { ok: true, json: async () => ({ id: `PHOTO-${photoUploads}` }) };
    }
    if (url.includes('/PAGE-99/feed')) {
      return { ok: true, json: async () => ({ id: 'POST-CAROUSEL-10' }) };
    }
    if (url.includes('/POST-REEL-1?fields=')) {
      return { ok: true, json: async () => ({ id: 'POST-REEL-1', is_published: true, permalink_url: 'https://facebook.com/reel/1' }) };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };

  try {
    const fb = createFacebookPublisher({ vault, fetchImpl });

    // Preflight detects unpublished/dev mode page
    pagePublished = false;
    const preDev = await fb.preflight({ storageChannelId: 'demo', accountId: 'PAGE-99' });
    assert.equal(preDev.publishReady, false);
    assert.ok(preDev.liveModeWarning);

    // Preflight ready when Live + permissions granted
    pagePublished = true;
    const preOk = await fb.preflight({ storageChannelId: 'demo', accountId: 'PAGE-99' });
    assert.equal(preOk.publishReady, true);

    // Schedule Reel with SHA-256 verification
    const videoBytes = Buffer.from('fake-mp4-binary-reel-bytes');
    const scheduledFor = new Date(Date.now() + 2 * 3600_000).toISOString();
    const reel = await fb.publishReel({
      storageChannelId: 'demo',
      accountId: 'PAGE-99',
      description: 'Reel de prueba #Editorial',
      scheduledFor,
      stream: Readable.from([videoBytes]),
      byteCount: videoBytes.length,
      contentDigest: sha256(videoBytes)
    });
    assert.equal(reel.remoteId, 'POST-REEL-1');
    assert.equal(reel.remoteStatus, 'scheduled');
    assert.ok(Array.isArray(reel.assistedSteps) && reel.assistedSteps.length >= 1);

    // Schedule 10-image Carousel with ordered SHA-256 manifest
    const images = Array.from({ length: 10 }, (_, i) => {
      const bytes = Buffer.from(`slide-jpeg-bytes-${i}`);
      return { bytes, byteCount: bytes.length, digest: sha256(bytes), mimeType: 'image/jpeg' };
    });
    const manifest = carouselDigest(images.map(x => x.digest));
    const carousel = await fb.publishCarousel({
      storageChannelId: 'demo',
      accountId: 'PAGE-99',
      description: 'Carrusel 10 imágenes',
      scheduledFor,
      images,
      expectedCarouselDigest: manifest
    });
    assert.equal(photoUploads, 10);
    assert.equal(carousel.remoteId, 'POST-CAROUSEL-10');
    assert.equal(carousel.carouselDigest, manifest);

    // Observe remote confirmation
    const obs = await fb.observe({ storageChannelId: 'demo', accountId: 'PAGE-99', remoteId: 'POST-REEL-1' });
    assert.equal(obs.remoteStatus, 'published');
    assert.equal(obs.permalinkUrl, 'https://facebook.com/reel/1');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Zernio API v2: encrypted key, ZCR enforcement, consent gate, TikTok creator-info & non-public Creator Inbox guard', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mr-zernio-'));
  const path = join(dir, 'connections.enc');
  const key = randomBytes(32);
  const vault = createEncryptedVault({ path, key });
  const secretApiKey = 'zernio_live_secret_key_987654321';
  let zcrMode = 'none';
  let postStatus = 'creator_inbox';
  let presignSeq = 0;

  const fetchImpl = async (url, opts) => {
    if (url === 'https://api.zernio.com/v1/content-retention') {
      return { ok: true, json: async () => ({ mode: zcrMode, profileIds: ['prof-1'] }) };
    }
    if (url === 'https://api.zernio.com/v2/accounts') {
      return {
        ok: true,
        json: async () => ({
          plan: 'free',
          accountLimit: 2,
          accounts: [
            { id: 'acc-ig-1', platform: 'instagram', username: 'brand.ig', displayName: 'Brand IG', followersCount: 4200, postsCount: 55, isActive: true },
            { id: 'acc-tt-1', platform: 'tiktok', username: 'brandtt', displayName: 'Brand TT', followersCount: 8100, postsCount: 40, isActive: true }
          ]
        })
      };
    }
    if (url === 'https://api.zernio.com/v1/accounts/acc-tt-1/tiktok/creator-info') {
      return {
        ok: true,
        json: async () => ({ privacyLevels: ['PUBLIC_TO_EVERYONE', 'SELF_ONLY'], commentDisabled: false, duetDisabled: false, stitchDisabled: true })
      };
    }
    if (url === 'https://api.zernio.com/v1/media/presign') {
      presignSeq++;
      return { ok: true, json: async () => ({ uploadUrl: `https://uploads.zernio.com/put/${presignSeq}`, publicUrl: `https://cdn.zernio.com/media/${presignSeq}.mp4` }) };
    }
    if (url.startsWith('https://uploads.zernio.com/put/')) {
      assert.equal(opts.method, 'PUT');
      return { ok: true, json: async () => ({}) };
    }
    if (url === 'https://api.zernio.com/v2/posts' && opts.method === 'POST') {
      return { ok: true, json: async () => ({ id: 'zpost-1', status: postStatus }) };
    }
    if (url === 'https://api.zernio.com/v2/posts/zpost-1') {
      return { ok: true, json: async () => ({ id: 'zpost-1', status: postStatus, platforms: [{ platformPostUrl: 'https://tiktok.com/@brandtt/video/1' }] }) };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };

  try {
    const zernio = createZernioPublisher({ vault, fetchImpl });
    const status = await zernio.connect({ apiKey: secretApiKey, tempStorageConsent: false });
    assert.equal(status.connected, true);
    assert.equal(status.accounts.length, 2);
    assert.equal(status.zeroContentRetention.active, true);
    // Secret API key NEVER appears in plaintext on disk or in public status
    assert.equal(readFileSync(path, 'utf8').includes(secretApiKey), false);
    assert.equal(JSON.stringify(status).includes(secretApiKey), false);

    // Upload blocked without explicit temporary storage consent
    const vid = Buffer.from('mp4-bytes-zernio');
    await assert.rejects(() => zernio.publishOrSchedule({
      platform: 'tiktok',
      accountId: 'acc-tt-1',
      format: 'video',
      content: 'Hola TikTok',
      assets: [{ type: 'video', bytes: vid, digest: sha256(vid) }],
      tiktokSettings: { privacy_level: 'PUBLIC_TO_EVERYONE', allow_comment: true, allow_duet: true, allow_stitch: false, content_preview_confirmed: true, express_consent_given: true }
    }), { code: 'ZERNIO_TEMP_STORAGE_CONSENT_REQUIRED' });

    // Grant consent, verify Creator Inbox is NEVER reported as public published!
    zernio.setTempStorageConsent(true);
    const ttRes = await zernio.publishOrSchedule({
      platform: 'tiktok',
      accountId: 'acc-tt-1',
      format: 'video',
      content: 'Hola TikTok',
      assets: [{ type: 'video', bytes: vid, digest: sha256(vid) }],
      tiktokSettings: { privacy_level: 'PUBLIC_TO_EVERYONE', allow_comment: true, allow_duet: true, allow_stitch: true, content_preview_confirmed: true, express_consent_given: true }
    });
    assert.equal(ttRes.remoteStatus, 'creator_inbox_pending');
    assert.equal(ttRes.isPublicPublished, false);

    // If ZCR turns off, block immediately!
    zcrMode = 'standard';
    await assert.rejects(() => zernio.publishOrSchedule({
      platform: 'instagram',
      accountId: 'acc-ig-1',
      format: 'reel',
      content: 'Hola IG',
      assets: [{ type: 'video', bytes: vid, digest: sha256(vid) }]
    }), { code: 'ZERNIO_ZERO_RETENTION_REQUIRED' });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Hybrid orchestrator: 4-network batch with fault isolation, quota deferral, duplicate prevention across restart, and HTTP Zernio routes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mr-hyb-'));
  const path = join(dir, 'connections.enc');
  const key = randomBytes(32);
  const nowIso = new Date().toISOString();
  const vault = createEncryptedVault({ path, key });

  vault.set('social:demo:facebook', {
    platform: 'facebook',
    token: 'fake-fb-token-123456',
    version: 'v27.0',
    accounts: [{ id: 'FB-1', name: 'Marca FB' }],
    profiles: [{ platform: 'facebook', id: 'FB-1', name: 'Marca FB', followers: 1000, posts: null, views: null, updatedAt: nowIso }],
    verifiedAt: nowIso
  });
  const YT_CH1 = 'UC' + '1'.repeat(22);
  vault.set('social:demo:youtube', {
    platform: 'youtube',
    token: 'fake-yt-token-123456',
    version: 'v27.0',
    accounts: [{ id: YT_CH1, name: 'Marca YT' }],
    profiles: [{ platform: 'youtube', id: YT_CH1, name: 'Marca YT', followers: 5000, posts: 10, views: 50000, updatedAt: nowIso }],
    oauth: { clientId: 'a.apps.googleusercontent.com', clientSecret: '12345678', refreshToken: 'rf-1', scopes: ['https://www.googleapis.com/auth/youtube.readonly', 'https://www.googleapis.com/auth/youtube.upload', 'https://www.googleapis.com/auth/youtube.force-ssl'], expiresAt: Date.now() + 3600_000 },
    verifiedAt: nowIso
  });

  let igRateLimited = true;
  let presignN = 0;
  let captionSeq = 0;
  const uploadedCaptions = [];
  const SRT_B64 = Buffer.from('1\n00:00:00,000 --> 00:00:02,000\nSubtitulo oficial\n').toString('base64');
  const fetchImpl = async (url, opts) => {
    // Zernio
    if (url === 'https://api.zernio.com/v1/content-retention') return { ok: true, json: async () => ({ mode: 'none' }) };
    if (url === 'https://api.zernio.com/v2/accounts') return { ok: true, json: async () => ({ plan: 'free', accountLimit: 2, accounts: [{ id: 'IG-1', platform: 'instagram', username: 'marca.ig', isActive: true }, { id: 'TT-1', platform: 'tiktok', username: 'marcatk', isActive: true }] }) };
    if (url === 'https://api.zernio.com/v1/accounts/TT-1/tiktok/creator-info') return { ok: true, json: async () => ({ privacyLevels: ['PUBLIC_TO_EVERYONE'], commentDisabled: false, duetDisabled: false, stitchDisabled: false }) };
    if (url === 'https://api.zernio.com/v1/media/presign') { presignN++; return { ok: true, json: async () => ({ uploadUrl: `https://uploads.zernio.com/u/${presignN}`, publicUrl: `https://cdn.zernio.com/m/${presignN}.mp4` }) }; }
    if (url.startsWith('https://uploads.zernio.com/')) return { ok: true, json: async () => ({}) };
    if (url === 'https://api.zernio.com/v2/posts' && opts.method === 'POST') {
      const b = JSON.parse(opts.body);
      if (b.platforms[0].platform === 'instagram' && igRateLimited) {
        return { ok: false, status: 429, headers: { get: (h) => h.toLowerCase() === 'retry-after' ? '1800' : null }, json: async () => ({}) };
      }
      return { ok: true, json: async () => ({ id: `Z-${b.platforms[0].platform}-1`, status: 'scheduled' }) };
    }
    // Facebook
    if (url.includes('/me/permissions')) return { ok: true, json: async () => ({ data: [{ permission: 'pages_manage_posts', status: 'granted' }, { permission: 'pages_read_engagement', status: 'granted' }] }) };
    if (url.includes('/me/accounts')) return { ok: true, json: async () => ({ data: [{ id: 'FB-1', name: 'Marca FB', access_token: 'page-tok', is_published: true }] }) };
    if (url.includes('/video_reels')) return { ok: true, json: async () => String(opts.body).includes('"start"') ? { video_id: 'FBV1', upload_url: 'https://rupload.facebook.com/v27.0/FBV1' } : { success: true, post_id: 'FBP1' } };
    if (url.startsWith('https://rupload.facebook.com/')) return { ok: true, json: async () => ({ success: true }) };
    if (url.includes('/FB-1/photos')) return { ok: true, json: async () => ({ id: `FBPHOTO-${++presignN}` }) };
    if (url.includes('/FB-1/feed')) return { ok: true, json: async () => ({ id: `FBCAR-${++presignN}` }) };
    // YouTube
    if (url.includes('youtube/v3/channels')) return { ok: true, json: async () => ({ items: [{ id: YT_CH1, snippet: { title: 'Marca YT' } }] }) };
    if (url.includes('/upload/youtube/v3/videos?uploadType=resumable')) return { ok: true, headers: { get: (h) => h.toLowerCase() === 'location' ? 'https://youtube.googleapis.com/upload/youtube/v3/videos?upload_id=abc' : null }, json: async () => ({}) };
    if (url.includes('upload_id=abc')) return { ok: true, json: async () => ({ id: 'YTVID123456' }) };
    if (url.includes('/upload/youtube/v3/captions')) {
      const lang = String(opts.body ?? '').includes('"language":"en"') ? 'en' : 'es';
      const id = `CAP-${lang}-${++captionSeq}`;
      uploadedCaptions.push({ id, snippet: { language: lang, status: 'serving', trackKind: 'standard' } });
      return { ok: true, json: async () => ({ id, snippet: { language: lang, status: 'serving', trackKind: 'standard' } }) };
    }
    if (url.includes('youtube/v3/captions?')) {
      return { ok: true, json: async () => ({ items: [...uploadedCaptions] }) };
    }
    if (url.includes('/upload/youtube/v3/thumbnails/set')) return { ok: true, json: async () => ({ items: [] }) };
    if (url.includes('youtube/v3/videos?part=snippet')) return { ok: true, json: async () => ({ items: [{ id: 'YTVID123456', snippet: { channelId: YT_CH1 }, status: { privacyStatus: 'private' } }] }) };
    if (url.includes('youtube/v3/videos?part=status')) {
      const b = JSON.parse(opts.body);
      return { ok: true, json: async () => ({ id: 'YTVID123456', status: { privacyStatus: 'private', publishAt: b.status.publishAt } }) };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };

  const server = createSimulationHttpServer({ demoOnly: true, localAccountCheck: true, credentialVault: vault, accountFetch: fetchImpl });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;

  try {
    const boot = await fetch(`${base}/api/v1/demo/bootstrap`);
    const { csrf } = await boot.json();
    const cookie = boot.headers.get('set-cookie').split(';')[0];
    const b1Id = (await (await fetch(`${base}/api/v1/local/brands`, { headers: { cookie } })).json()).brands[0].id;

    // Regression: Facebook renewal must update the original credential, not a second alias.
    const renewed = await fetch(`${base}/api/v1/local/connections/action`, {
      method:'POST',headers:{cookie,'content-type':'application/json','x-csrf-token':csrf,origin:base},
      body:JSON.stringify({action:'replace',channelId:b1Id,provider:'facebook',token:'renewed-fb-token-123456',version:'v27.0',remember:true})
    });
    assert.equal(renewed.status,200);
    const renewedBody = await renewed.json();
    assert.equal(renewedBody.connection.accountId,'FB-1');
    assert.equal(renewedBody.connection.power,'ON');
    assert.equal(vault.get('social:demo:facebook').token,'renewed-fb-token-123456');
    assert.equal(vault.get(`social:${b1Id}:facebook`),null);
    const fbSnapshot = (await (await fetch(`${base}/api/v1/local/connections?channelId=${encodeURIComponent(b1Id)}`, {headers:{cookie}})).json()).connections.find(c=>c.provider==='facebook');
    assert.equal(fbSnapshot.power,'ON');
    assert.equal(fbSnapshot.accountId,'FB-1');

    // Connect Zernio over HTTP & auto-sync IG + TikTok into brand-1
    const zConn = await fetch(`${base}/api/v1/local/zernio/action`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json', 'x-csrf-token': csrf, origin: base },
      body: JSON.stringify({ action: 'connect', apiKey: 'zernio_test_key_123456', tempStorageConsent: true, brandId: b1Id })
    });
    assert.equal(zConn.status, 200);
    const zBody = await zConn.json();
    assert.equal(zBody.zernio.accounts.length, 2);

    // Unified preflight reports all 4 networks ready!
    const pre = await (await fetch(`${base}/api/v1/local/hybrid/preflight?channelId=${encodeURIComponent(b1Id)}`, { headers: { cookie } })).json();
    assert.equal(pre.readyCount, 4);

    // Execute 4-network batch: Instagram hits 429 (deferred_quota), while YouTube, Facebook, and TikTok ALL schedule cleanly!
    const videoBytes = Buffer.from('original-video-bytes-for-4-networks');
    const coverBytes = Buffer.from('original-cover-jpeg');
    const videoDigest = sha256(videoBytes);
    const scheduledFor = new Date(Date.now() + 2 * 3600_000).toISOString();

    const batchItems = [
      { platform: 'youtube', format: 'short', accountId: YT_CH1, title: 'Video 1', description: 'Desc YT', scheduledFor, bytes: videoBytes, byteCount: videoBytes.length, contentDigest: videoDigest, tracks: { es: SRT_B64, en: SRT_B64 }, coverAsset: { bytes: coverBytes, mimeType: 'image/jpeg' }, audienceMadeForKids: false, containsSyntheticMedia: false },
      { platform: 'facebook', format: 'reel', accountId: 'FB-1', description: 'Desc FB', scheduledFor, bytes: videoBytes, byteCount: videoBytes.length, contentDigest: videoDigest },
      { platform: 'instagram', format: 'reel', accountId: 'IG-1', description: 'Desc IG', scheduledFor, bytes: videoBytes, byteCount: videoBytes.length, contentDigest: videoDigest },
      { platform: 'tiktok', format: 'video', accountId: 'TT-1', description: 'Desc TT', scheduledFor, bytes: videoBytes, byteCount: videoBytes.length, contentDigest: videoDigest, tiktokSettings: { privacy_level: 'PUBLIC_TO_EVERYONE', allow_comment: true, allow_duet: true, allow_stitch: true, content_preview_confirmed: true, express_consent_given: true } }
    ];

    const run1 = await server.hybridOrchestrator.executeApprovedBatch({ brandId: b1Id, approved: true, items: batchItems });
    assert.equal(run1.outcomes.find(o => o.platform === 'youtube').state, 'remote_scheduled');
    assert.equal(run1.outcomes.find(o => o.platform === 'facebook').state, 'remote_scheduled');
    assert.equal(run1.outcomes.find(o => o.platform === 'tiktok').state, 'remote_scheduled');
    assert.equal(run1.outcomes.find(o => o.platform === 'instagram').state, 'deferred_quota');
    assert.ok(run1.outcomes.find(o => o.platform === 'instagram').deferredUntil);

    // Re-running the same batch prevents duplicates for YT/FB/TT and schedules previously deferred IG once quota clears!
    igRateLimited = false;
    const run2 = await server.hybridOrchestrator.executeApprovedBatch({ brandId: b1Id, approved: true, items: batchItems });
    assert.equal(run2.outcomes.find(o => o.platform === 'youtube').duplicate, true);
    assert.equal(run2.outcomes.find(o => o.platform === 'facebook').duplicate, true);
    assert.equal(run2.outcomes.find(o => o.platform === 'tiktok').duplicate, true);
    assert.equal(run2.outcomes.find(o => o.platform === 'instagram').state, 'remote_scheduled');
    assert.equal(run2.outcomes.find(o => o.platform === 'instagram').duplicate, false);

    // YT-01: Missing English SRT blocks YouTube cleanly while other networks proceed!
    const v2Bytes = Buffer.from('video-2-missing-en-srt');
    const v2Digest = sha256(v2Bytes);
    const missingSrtRun = await server.hybridOrchestrator.executeApprovedBatch({
      brandId: b1Id,
      approved: true,
      items: [
        { platform: 'youtube', format: 'short', accountId: YT_CH1, title: 'Video 2', description: 'Sin EN', scheduledFor, bytes: v2Bytes, byteCount: v2Bytes.length, contentDigest: v2Digest, tracks: { es: SRT_B64, en: null } },
        { platform: 'facebook', format: 'reel', accountId: 'FB-1', description: 'FB OK', scheduledFor, bytes: v2Bytes, byteCount: v2Bytes.length, contentDigest: v2Digest }
      ]
    });
    assert.equal(missingSrtRun.outcomes.find(o => o.platform === 'youtube').state, 'action_required');
    assert.equal(missingSrtRun.outcomes.find(o => o.platform === 'youtube').lastErrorCode, 'YOUTUBE_SRT_ES_EN_REQUIRED');
    assert.equal(missingSrtRun.outcomes.find(o => o.platform === 'facebook').state, 'remote_scheduled');
  } finally {
    await new Promise(r => server.close(r));
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Daily 40-destination lot (8 videos + 10-image carousel + carousel video x 4 networks), YT-02 Community assisted confirmation & HTTP owner-secret gate', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mr-daily40-'));
  const path = join(dir, 'connections.enc');
  const key = randomBytes(32);
  const nowIso = new Date().toISOString();
  const ownerSecret = 'owner-secret-for-hybrid-multichannel-tests-32chars';
  const vault = createEncryptedVault({ path, key });

  vault.set('social:demo:facebook', {
    platform: 'facebook',
    token: 'fake-fb-token-daily40',
    version: 'v27.0',
    accounts: [{ id: 'FB-40', name: 'Marca 40 FB' }],
    profiles: [{ platform: 'facebook', id: 'FB-40', name: 'Marca 40 FB', followers: 1000, updatedAt: nowIso }],
    verifiedAt: nowIso
  });
  const YT_CH40 = 'UC' + '4'.repeat(22);
  vault.set('social:demo:youtube', {
    platform: 'youtube',
    token: 'fake-yt-token-daily40',
    version: 'v27.0',
    accounts: [{ id: YT_CH40, name: 'Marca 40 YT' }],
    profiles: [{ platform: 'youtube', id: YT_CH40, name: 'Marca 40 YT', followers: 5000, updatedAt: nowIso }],
    oauth: { clientId: 'a.apps.googleusercontent.com', clientSecret: '12345678', refreshToken: 'rf-40', scopes: ['https://www.googleapis.com/auth/youtube.readonly', 'https://www.googleapis.com/auth/youtube.upload', 'https://www.googleapis.com/auth/youtube.force-ssl'], expiresAt: Date.now() + 3600_000 },
    verifiedAt: nowIso
  });

  let seq = 0;
  const captionsByVideo = new Map();
  const SRT_B64 = Buffer.from('1\n00:00:00,000 --> 00:00:02,000\nSubtitulo diario\n').toString('base64');
  const fetchImpl = async (url, opts) => {
    if (url === 'https://api.zernio.com/v1/content-retention') return { ok: true, json: async () => ({ mode: 'none' }) };
    if (url === 'https://api.zernio.com/v2/accounts') return { ok: true, json: async () => ({ plan: 'free', accountLimit: 2, accounts: [{ id: 'IG-40', platform: 'instagram', username: 'm40.ig', isActive: true }, { id: 'TT-40', platform: 'tiktok', username: 'm40tt', isActive: true }] }) };
    if (url === 'https://api.zernio.com/v1/accounts/TT-40/tiktok/creator-info') return { ok: true, json: async () => ({ privacyLevels: ['PUBLIC_TO_EVERYONE'], commentDisabled: false, duetDisabled: false, stitchDisabled: false }) };
    if (url === 'https://api.zernio.com/v1/media/presign') { const n = ++seq; return { ok: true, json: async () => ({ uploadUrl: `https://uploads.zernio.com/u/${n}`, publicUrl: `https://cdn.zernio.com/m/${n}.bin` }) }; }
    if (url.startsWith('https://uploads.zernio.com/')) return { ok: true, json: async () => ({}) };
    if (url === 'https://api.zernio.com/v2/posts' && opts.method === 'POST') return { ok: true, json: async () => ({ id: `ZP-${++seq}`, status: 'scheduled' }) };
    if (url.includes('/me/permissions')) return { ok: true, json: async () => ({ data: [{ permission: 'pages_manage_posts', status: 'granted' }, { permission: 'pages_read_engagement', status: 'granted' }] }) };
    if (url.includes('/me/accounts')) return { ok: true, json: async () => ({ data: [{ id: 'FB-40', name: 'Marca 40 FB', access_token: 'pg-tok-40', is_published: true }] }) };
    if (url.includes('/video_reels')) return { ok: true, json: async () => String(opts.body).includes('"start"') ? { video_id: `FBV-${++seq}`, upload_url: `https://rupload.facebook.com/v27.0/FBV-${seq}` } : { success: true, post_id: `FBP-${++seq}` } };
    if (url.startsWith('https://rupload.facebook.com/')) return { ok: true, json: async () => ({ success: true }) };
    if (url.includes('/FB-40/photos')) return { ok: true, json: async () => ({ id: `FBPH-${++seq}` }) };
    if (url.includes('/FB-40/feed')) return { ok: true, json: async () => ({ id: `FBFD-${++seq}` }) };
    if (url.includes('youtube/v3/channels')) return { ok: true, json: async () => ({ items: [{ id: YT_CH40, snippet: { title: 'Marca 40 YT' } }] }) };
    if (url.includes('/upload/youtube/v3/videos?uploadType=resumable')) { const n = ++seq; return { ok: true, headers: { get: (h) => h.toLowerCase() === 'location' ? `https://youtube.googleapis.com/upload/youtube/v3/videos?upload_id=u${n}` : null }, json: async () => ({}) }; }
    if (url.includes('upload_id=')) { const vid = `YTV40${String(++seq).padStart(6, '0')}`; captionsByVideo.set(vid, []); return { ok: true, json: async () => ({ id: vid }) }; }
    if (url.includes('/upload/youtube/v3/captions')) {
      const bodyStr = String(opts.body ?? '');
      const mVid = /"videoId":"([^"]+)"/.exec(bodyStr);
      const vid = mVid ? mVid[1] : 'YTV40000001';
      const lang = bodyStr.includes('"language":"en"') ? 'en' : 'es';
      const item = { id: `C-${vid}-${lang}`, snippet: { language: lang, status: 'serving', trackKind: 'standard' } };
      if (!captionsByVideo.has(vid)) captionsByVideo.set(vid, []);
      captionsByVideo.get(vid).push(item);
      return { ok: true, json: async () => item };
    }
    if (url.includes('youtube/v3/captions?')) {
      const u = new URL(url);
      const vid = u.searchParams.get('videoId');
      return { ok: true, json: async () => ({ items: captionsByVideo.get(vid) ?? [] }) };
    }
    if (url.includes('youtube/v3/videos?part=snippet')) {
      const u = new URL(url);
      const vid = u.searchParams.get('id');
      return { ok: true, json: async () => ({ items: [{ id: vid, snippet: { channelId: YT_CH40 }, status: { privacyStatus: 'private' } }] }) };
    }
    if (url.includes('youtube/v3/videos?part=status')) {
      const b = JSON.parse(opts.body);
      return { ok: true, json: async () => ({ id: b.id, status: { privacyStatus: 'private', publishAt: b.status.publishAt } }) };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };

  const server = createSimulationHttpServer({ demoOnly: true, localAccountCheck: true, credentialVault: vault, accountFetch: fetchImpl, ownerSecret });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;

  try {
    const boot = await fetch(`${base}/api/v1/demo/bootstrap`);
    const { csrf } = await boot.json();
    const cookie = boot.headers.get('set-cookie').split(';')[0];
    const b1Id = (await (await fetch(`${base}/api/v1/local/brands`, { headers: { cookie } })).json()).brands[0].id;

    // Availability reports all 4 networks + youtube_community assisted!
    const avail = await (await fetch(`${base}/api/v1/local/publishing/availability`, { headers: { cookie } })).json();
    assert.equal(avail.enabled, true);
    assert.equal(avail.hybrid, true);
    assert.deepEqual([...avail.platforms].sort(), ['facebook', 'instagram', 'tiktok', 'youtube']);
    assert.deepEqual(avail.assisted, ['youtube_community']);

    // Connect Zernio
    await fetch(`${base}/api/v1/local/zernio/action`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json', 'x-csrf-token': csrf, origin: base },
      body: JSON.stringify({ action: 'connect', apiKey: 'zernio_40_key_123456', tempStorageConsent: true, brandId: b1Id })
    });

    // Security gate: /api/v1/local/hybrid/execute-item rejects missing owner secret with 403!
    const denied = await fetch(`${base}/api/v1/local/hybrid/execute-item`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json', 'x-csrf-token': csrf, origin: base },
      body: JSON.stringify({ brandId: b1Id, approved: true, item: { platform: 'facebook' } })
    });
    assert.equal(denied.status, 403);

    // Build full daily lot: 8 short videos + 1 carousel-derived MP4 + 1 10-image carousel x 4 networks = 40 destinations!
    const scheduledFor = new Date(Date.now() + 3 * 3600_000).toISOString();
    const ttSettings = { privacy_level: 'PUBLIC_TO_EVERYONE', allow_comment: true, allow_duet: true, allow_stitch: true, content_preview_confirmed: true, express_consent_given: true };
    const dailyItems = [];

    for (let v = 1; v <= 9; v++) {
      const bytes = Buffer.from(`daily-video-${v}-payload`);
      const digest = sha256(bytes);
      dailyItems.push(
        { platform: 'facebook', format: 'reel', accountId: 'FB-40', description: `FB V${v}`, scheduledFor, bytes, byteCount: bytes.length, contentDigest: digest },
        { platform: 'instagram', format: 'reel', accountId: 'IG-40', description: `IG V${v}`, scheduledFor, bytes, byteCount: bytes.length, contentDigest: digest },
        { platform: 'tiktok', format: 'video', accountId: 'TT-40', description: `TT V${v}`, scheduledFor, bytes, byteCount: bytes.length, contentDigest: digest, tiktokSettings: ttSettings },
        { platform: 'youtube', format: 'short', accountId: YT_CH40, title: `YT V${v}`, description: `Desc YT V${v}`, scheduledFor, bytes, byteCount: bytes.length, contentDigest: digest, tracks: { es: SRT_B64, en: SRT_B64 }, audienceMadeForKids: false, containsSyntheticMedia: false }
      );
    }

    const slides = Array.from({ length: 10 }, (_, idx) => {
      const bytes = Buffer.from(`daily-slide-${String(idx + 1).padStart(3, '0')}`);
      return { order: idx + 1, type: 'image', filename: `slide_${String(idx + 1).padStart(3, '0')}.jpg`, mimeType: 'image/jpeg', bytes, byteCount: bytes.length, digest: sha256(bytes) };
    });
    const carDigest = carouselDigest(slides.map(s => s.digest));
    dailyItems.push(
      { platform: 'facebook', format: 'carousel', accountId: 'FB-40', description: 'FB Carrusel 10', scheduledFor, images: slides, contentDigest: carDigest },
      { platform: 'instagram', format: 'carousel', accountId: 'IG-40', description: 'IG Carrusel 10', scheduledFor, assets: slides, contentDigest: carDigest },
      { platform: 'tiktok', format: 'carousel', accountId: 'TT-40', description: 'TT Carrusel 10', scheduledFor, assets: slides, contentDigest: carDigest, tiktokSettings: ttSettings },
      { platform: 'youtube', format: 'carousel', accountId: YT_CH40, title: 'YT Comunidad 10', description: 'Carrusel Comunidad', scheduledFor, contentDigest: carDigest }
    );
    assert.equal(dailyItems.length, 40);

    const dailyRun = await server.hybridOrchestrator.executeApprovedBatch({ brandId: b1Id, approved: true, items: dailyItems });
    assert.equal(dailyRun.outcomes.length, 40);
    const confirmed = dailyRun.outcomes.filter(o => o.state === 'remote_scheduled');
    const ytCommunity = dailyRun.outcomes.find(o => o.platform === 'youtube' && o.format === 'carousel');
    assert.equal(confirmed.length, 39);
    assert.equal(ytCommunity.state, 'assisted_manual_pending');
    assert.equal(ytCommunity.evidenceSource, 'assisted_handoff');
    assert.equal(ytCommunity.officialStudioUrl, `https://studio.youtube.com/channel/${YT_CH40}/content/posts`);
    assert.ok(ytCommunity.assistedSteps.length >= 3);

    // Owner confirms YT-02 Community carousel manually via HTTP endpoint!
    const confirmRes = await fetch(`${base}/api/v1/local/hybrid/confirm-assisted`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json', 'x-csrf-token': csrf, 'x-mr-owner-secret': ownerSecret, origin: base },
      body: JSON.stringify({ brandId: b1Id, id: ytCommunity.id, manualUrl: 'https://www.youtube.com/post/UgkxManual123' })
    });
    assert.equal(confirmRes.status, 200);
    const confirmBody = await confirmRes.json();
    assert.equal(confirmBody.job.state, 'manual_confirmed');
    assert.equal(confirmBody.job.evidenceSource, 'owner_manual_confirmation');
    assert.equal(confirmBody.job.permalinkUrl, 'https://www.youtube.com/post/UgkxManual123');
  } finally {
    await new Promise(r => server.close(r));
    rmSync(dir, { recursive: true, force: true });
  }
});
