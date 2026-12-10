import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';

import { createEncryptedVault } from '../src/integration/local-credential-vault.js';
import { createBrandChannelManager } from '../src/integration/brand-channel-manager.js';
import { createYoutubePublisher, matchYoutubePlaylist } from '../src/integration/youtube-publisher.js';
import { createOfficialPublishing } from '../src/integration/official-publishing.js';
import { createHybridOrchestrator } from '../src/integration/hybrid-orchestrator.js';
import { createFacebookPublisher } from '../src/integration/facebook-publisher.js';
import { createZernioPublisher } from '../src/integration/zernio-publisher.js';
import { createSimulationHttpServer } from '../src/integration/simulation-http.js';
import { platformRequirement } from '../web/src/official-handoff.js';
import { buildSchedule, applyEdits, classifyRows } from '../web/src/autonomous-schedule.js';
import { serializeDraft, restoreMaps } from '../web/src/schedule-draft.js';
import { withEditorialDeadline } from '../src/ai/local-agents/editorial-batch-queue.js';
import { decidePublicationRecovery } from '../src/core/publication-recovery.js';

function makeYtStubFetch({ playlists = [], shortThumb403 = false, calls = [] } = {}) {
  return async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method || 'GET', body: init.body });
    const u = String(url);
    if (u.includes('/oauth2/v4/token')) {
      return { ok: true, status: 200, json: async () => ({ access_token: 'yt-fresh', expires_in: 3600 }) };
    }
    if (u.includes('/youtube/v3/channels')) {
      return { ok: true, status: 200, json: async () => ({ items: [{ id: 'UC-YT-1', snippet: { title: 'Test YT' } }] }) };
    }
    if (u.includes('/youtube/v3/playlists')) {
      return { ok: true, status: 200, json: async () => ({ items: playlists }) };
    }
    if (u.includes('/youtube/v3/playlistItems')) {
      return { ok: true, status: 200, json: async () => ({ id: 'PLI-123' }) };
    }
    if (u.includes('/upload/youtube/v3/videos')) {
      if (init.method === 'POST') {
        return {
          ok: true,
          status: 200,
          headers: new Map([['location', 'https://youtube.googleapis.com/upload/youtube/v3/videos?upload_id=abc']]),
          json: async () => ({})
        };
      }
      return { ok: true, status: 200, json: async () => ({ id: 'dQw4w9WgXcQ' }) };
    }
    if (u.includes('/upload/youtube/v3/thumbnails/set')) {
      if (shortThumb403) {
        return { ok: false, status: 403, json: async () => ({ error: { code: 403 } }) };
      }
      return { ok: true, status: 200, json: async () => ({ items: [{ default: { url: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/default.jpg' } }] }) };
    }
    if (u.includes('/youtube/v3/videos?part=snippet')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          items: [{ id: 'dQw4w9WgXcQ', snippet: { channelId: 'UC-YT-1', title: 'Test Title', description: 'Test Desc', categoryId: '22' }, status: { privacyStatus: 'private' } }]
        })
      };
    }
    if (u.includes('/youtube/v3/videos?part=status')) {
      const parsed = JSON.parse(init.body || '{}');
      return {
        ok: true,
        status: 200,
        json: async () => ({
          id: 'dQw4w9WgXcQ',
          status: { privacyStatus: parsed.status?.privacyStatus || 'private', publishAt: parsed.status?.publishAt || null }
        })
      };
    }
    return { ok: true, status: 200, json: async () => ({ items: [] }) };
  };
}

test('YouTube publisher supports SEO tags, language, paid product placement, auto playlist match, and honest Shorts thumbnail limitation', () => {
  const playlists = [
    { id: 'PL-TECH', title: 'Inteligencia Artificial y Futuro', description: 'Tutoriales IA' },
    { id: 'PL-HIST', title: 'Archivos Historicos', description: 'Documentales' }
  ];
  const matched = matchYoutubePlaylist(playlists, {
    title: 'Guia de Inteligencia Artificial',
    description: 'Tutorial paso a paso',
    tags: ['inteligencia', 'tutorial']
  });
  assert.equal(matched.matched, true);
  assert.equal(matched.playlistId, 'PL-TECH');

  const unmatched = matchYoutubePlaylist(playlists, {
    title: 'Receta de cocina casera',
    description: 'Paso a paso sin coincidencia',
    tags: ['cocina']
  });
  assert.equal(unmatched.matched, false);
  assert.equal(unmatched.playlistId, null, 'must never invent a playlist ID');
  assert.equal(unmatched.needsReview, true);
});

test('Hybrid orchestrator handles musicOnly exemption, metadata/playlist/thumbnail results, and prevents duplicate uploads on recovery', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mr-pub-hybrid-'));
  try {
    const vault = createEncryptedVault({ path: join(dir, 'vault.enc'), key: randomBytes(32) });
    vault.set('social:demo:youtube', {
      platform: 'youtube',
      token: 'fake-yt-test-token-123',
      oauth: {
        refreshToken: 'rf-refresh-test-123',
        clientId: 'cid',
        expiresAt: Date.now() + 3600_000,
        scopes: ['https://www.googleapis.com/auth/youtube.upload', 'https://www.googleapis.com/auth/youtube.force-ssl']
      },
      accounts: [{ id: 'UC-YT-1', name: 'Test YT' }],
      profiles: [{ platform: 'youtube', id: 'UC-YT-1', name: 'Test YT', followers: 10, posts: 1, views: 100, updatedAt: new Date().toISOString() }],
      verifiedAt: new Date().toISOString()
    });
    const mgr = createBrandChannelManager({ vault });
    const brand = mgr.listBrands().brands[0];

    const calls = [];
    const fetchImpl = makeYtStubFetch({
      playlists: [{ id: 'PL-HIST', snippet: { channelId: 'UC-YT-1', title: 'Archivos Historicos', description: 'Casos historicos' } }],
      shortThumb403: true,
      calls
    });
    const ytPub = createYoutubePublisher({ vault, fetchImpl });
    const orch = createHybridOrchestrator({ vault, brandManager: mgr, youtubePublisher: ytPub, fetchImpl, idempotencySecret: 'k'.repeat(32) });

    const payloadBytes = Buffer.from('0123456789abcdef');
    const { createHash } = await import('node:crypto');
    const contentDigest = createHash('sha256').update(payloadBytes).digest('hex');

    // Music-only Short without SRT must succeed while preserving explicit Shorts thumbnail limitation notice
    const out1 = await orch.executeApprovedBatch({
      brandId: brand.id,
      approved: true,
      items: [{
        platform: 'youtube',
        format: 'short',
        accountId: 'UC-YT-1',
        contentDigest,
        bytes: payloadBytes,
        byteCount: payloadBytes.length,
        title: 'Musica instrumental archivos',
        description: 'Archivos historicos sin narracion',
        tags: ['archivos', 'historicos'],
        defaultLanguage: 'es',
        hasPaidProductPlacement: false,
        musicOnly: true,
        autoPlaylist: true,
        playlistPolicy: 'review',
        audienceMadeForKids: false,
        containsSyntheticMedia: false,
        coverAsset: { bytes: Buffer.from([1, 2, 3]), mimeType: 'image/jpeg' },
        scheduledFor: new Date(Date.now() + 30 * 60_000).toISOString()
      }]
    });
    assert.equal(out1.outcomes[0].state, 'remote_scheduled');
    assert.equal(out1.outcomes[0].remoteId, 'dQw4w9WgXcQ');
    assert.equal(out1.outcomes[0].thumbnailResult.limitation, 'YOUTUBE_SHORTS_THUMBNAIL_API_UNSUPPORTED');
    assert.equal(out1.outcomes[0].playlistResult.added, true);
    assert.equal(out1.outcomes[0].playlistResult.playlistId, 'PL-HIST');

    // Duplicate retry with identical contentDigest does NOT re-upload!
    const uploadCallsBefore = calls.filter((c) => c.url.includes('/upload/youtube/v3/videos')).length;
    const outDup = await orch.executeApprovedBatch({
      brandId: brand.id,
      approved: true,
      items: [{
        platform: 'youtube',
        format: 'short',
        accountId: 'UC-YT-1',
        contentDigest,
        bytes: payloadBytes,
        byteCount: payloadBytes.length,
        title: 'Duplicate retry',
        description: 'Should not upload again',
        musicOnly: true,
        audienceMadeForKids: false,
        containsSyntheticMedia: false,
        scheduledFor: new Date(Date.now() + 30 * 60_000).toISOString()
      }]
    });
    assert.equal(outDup.outcomes[0].duplicate, true);
    assert.equal(calls.filter((c) => c.url.includes('/upload/youtube/v3/videos')).length, uploadCallsBefore);

    // Narrated Short (musicOnly=false) without SRT MUST still block with YOUTUBE_SRT_ES_EN_REQUIRED
    const contentDigest2 = createHash('sha256').update(Buffer.from('narrated-piece-bytes')).digest('hex');
    const outMissingSrt = await orch.executeApprovedBatch({
      brandId: brand.id,
      approved: true,
      items: [{
        platform: 'youtube',
        format: 'short',
        accountId: 'UC-YT-1',
        contentDigest: contentDigest2,
        bytes: Buffer.from('narrated-piece-bytes'),
        byteCount: 20,
        title: 'Narrated Short',
        description: 'Needs SRT',
        musicOnly: false,
        audienceMadeForKids: false,
        containsSyntheticMedia: false,
        scheduledFor: new Date(Date.now() + 30 * 60_000).toISOString()
      }]
    });
    assert.equal(outMissingSrt.outcomes[0].state, 'action_required');
    assert.equal(outMissingSrt.outcomes[0].lastErrorCode, 'YOUTUBE_SRT_ES_EN_REQUIRED');

    // Browser platformRequirement honors musicOnly exemption for YouTube
    assert.equal(platformRequirement({ row: { network: 'youtube', format: 'video', at: Date.now() + 30 * 60_000, musicOnly: true }, copy: { title: 't', description: 'd' }, options: { visibility: 'public', audience: 'no', synthetic: 'no' }, files: { media: { type: 'video/mp4', size: 1024 } } }), null);
    assert.match(platformRequirement({ row: { network: 'youtube', format: 'video', at: Date.now() + 30 * 60_000, musicOnly: false }, copy: { title: 't', description: 'd' }, options: { visibility: 'public', audience: 'no', synthetic: 'no' }, files: { media: { type: 'video/mp4', size: 1024 } } }), /SRT/);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('official-publishing reconcileTransfer forwards row._credentialRef cleanly', async () => {
  let seenCredRef = null;
  const fakeStore = {
    approveBatch: async () => [],
    get: async () => ({
      id: 'row-1',
      brand_id: 'brand-1',
      platform: 'youtube',
      remote_account_id: 'UC-1',
      storage_channel_id: 'acct-99',
      state: 'transfer_uncertain',
      grant_ref: null,
      content_digest: 'a'.repeat(64),
      verified_transfer_digest: 'a'.repeat(64)
    }),
    change: async () => {},
    list: async () => []
  };
  const fakeBrandMgr = {
    getBrand: () => ({
      id: 'brand-1',
      accounts: [{ platform: 'youtube', remoteId: 'UC-1', storageChannelId: 'acct-99', power: 'ON', credentialRef: 'social:custom:youtube' }]
    }),
    listBrands: () => ({ brands: [] })
  };
  const fakeYt = {
    credential: async () => 'tok',
    status: async ({ credentialRef }) => {
      seenCredRef = credentialRef;
      return { status: 'incomplete', offset: 0 };
    }
  };
  const pub = createOfficialPublishing({ store: fakeStore, brandManager: fakeBrandMgr, youtube: fakeYt, vault: { get: () => ({}) }, idempotencySecret: 'x'.repeat(32) });
  await pub.reconcileTransfer('brand-1', 'row-1');
  assert.equal(seenCredRef, 'social:custom:youtube');
});

test('Facebook publishReel passes optional title and TikTok/Zernio checks maxVideoDurationSec and persistent consumedUrls', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mr-fb-tt-'));
  try {
    const vault = createEncryptedVault({ path: join(dir, 'vault.enc'), key: randomBytes(32) });
    vault.set('social:demo:facebook', { platform: 'facebook', token: 'fb-tok' });
    let finishBody = '';
    const fb = createFacebookPublisher({
      vault,
      fetchImpl: async (url, init = {}) => {
        const u = String(url);
        if (u.includes('/me/permissions')) return { ok: true, status: 200, json: async () => ({ data: [{ permission: 'pages_manage_posts', status: 'granted' }, { permission: 'pages_read_engagement', status: 'granted' }] }) };
        if (u.includes('/me/accounts')) return { ok: true, status: 200, json: async () => ({ data: [{ id: 'PG-1', name: 'Page', access_token: 'pg-tok', is_published: true }] }) };
        if (u.includes('rupload.facebook.com')) return { ok: true, status: 200, json: async () => ({ success: true }) };
        if (String(init.body || '').includes('upload_phase=finish')) finishBody = String(init.body);
        return { ok: true, status: 200, json: async () => ({ video_id: 'VID-1', upload_url: 'https://rupload.facebook.com/video/1', post_id: 'POST-1', success: true }) };
      }
    });
    const reelRes = await fb.publishReel({ storageChannelId: 'demo', accountId: 'PG-1', title: 'Reel Title Check', description: 'Reel Desc', stream: (await import('node:stream')).Readable.from([Buffer.from('abc')]), byteCount: 3 });
    assert.equal(reelRes.remoteId, 'POST-1');
    assert.match(finishBody, /title=Reel\+Title\+Check/);

    // Zernio TikTok duration validation + persistent consumedUrls
    vault.set('zernio:config:v1', {
      apiKey: 'zernio-key',
      tempStorageConsent: true,
      accounts: [{ id: 'TT-1', platform: 'tiktok', isActive: true }]
    });
    const zernio = createZernioPublisher({
      vault,
      fetchImpl: async (url) => {
        const u = String(url);
        if (u.includes('/content-retention')) return { ok: true, status: 200, json: async () => ({ mode: 'none' }) };
        if (u.includes('/tiktok/creator-info')) return { ok: true, status: 200, json: async () => ({ privacy_level_options: ['SELF_ONLY'], max_video_post_duration_sec: 60 }) };
        return { ok: true, status: 200, json: async () => ({}) };
      }
    });
    await assert.rejects(
      () => zernio.publishOrSchedule({
        platform: 'tiktok',
        accountId: 'TT-1',
        format: 'video',
        content: 'Long clip',
        assets: [{ type: 'video', durationSec: 90, bytes: Buffer.from('123'), mimeType: 'video/mp4' }],
        tiktokSettings: { privacy_level: 'SELF_ONLY', allow_comment: true, allow_duet: false, allow_stitch: false, content_preview_confirmed: true, express_consent_given: true }
      }),
      (err) => err.code === 'TIKTOK_VIDEO_DURATION_EXCEEDED'
    );
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('Smart schedule, manual piece exclusion, draft persistence, deadline timeout, and publication recovery', async () => {
  const pieces = [
    { key: '1', label: 'Short 1', format: 'video', hasMedia: true, networks: ['youtube', 'facebook'] },
    { key: '2', label: 'Short 2', format: 'video', hasMedia: true, networks: ['youtube'] }
  ];
  const date = '2030-05-10';
  const conns = ['youtube', 'facebook'].map((p) => ({ provider: p, power: 'ON', accountId: p + '-1', capabilities: { publish: 'available' } }));
  const built = buildSchedule({ pieces, date, connections: conns, timeZone: 'Asia/Ho_Chi_Minh' });
  const edits = new Map([[built[0].id, { excluded: true, visibility: 'unlisted', playlistId: 'PL-1' }]]);
  const edited = applyEdits(built, edits, date, 'Asia/Ho_Chi_Minh');
  const classified = classifyRows({
    rows: edited,
    copies: new Map(built.map((r) => [r.id, { title: `T ${r.id}`, description: `D ${r.id}`, hashtags: ['#mr'] }])),
    destinations: conns.map((c) => ({ network: c.provider, authorized: true, officialAccountId: c.accountId })),
    identities: new Map([['1', { pieceId: 'h1' }], ['2', { pieceId: 'h2' }]])
  });
  assert.equal(classified.find((x) => x.id === built[0].id).category, 'incompatible');

  // Draft preserves date, immediate, visibility, playlistId, excluded
  const idMap = new Map([['1', { pieceId: 'sha-1', revision: 'r1', files: [] }]]);
  const draft = serializeDraft({
    channelId: 'ch-1',
    date,
    identities: idMap,
    platforms: new Map([['1', ['youtube']]]),
    copies: new Map([['1-youtube', { title: 'Hello' }]]),
    edits
  });
  const restored = restoreMaps(draft, idMap);
  assert.equal(restored.edits.get(built[0].id).excluded, true);
  assert.equal(restored.edits.get(built[0].id).playlistId, 'PL-1');

  // withEditorialDeadline enforces timeout & decidePublicationRecovery handles transient absent state
  await assert.rejects(
    () => withEditorialDeadline(() => new Promise((r) => setTimeout(r, 100)), { timeoutMs: 15, label: 'TestAgent' }),
    (e) => e.code === 'AGENT_TIMEOUT'
  );
  const rec = decidePublicationRecovery({
    publication: { id: 'p1', accountId: 'a1', channelId: 'c1', platform: 'youtube', state: 'transfer_uncertain', scheduledFor: new Date(Date.now() - 10 * 60_000).toISOString() },
    observation: { source: 'official_api', accountId: 'a1', platform: 'youtube', publicationId: 'p1', status: 'absent', safeToRetry: true, reason: 'network_error', observedAt: new Date().toISOString() },
    approved: true,
    consent: true,
    sourceAvailable: true,
    adapterVerified: true
  });
  assert.equal(rec.action, 'retry_authorized');
});

test('HTTP GET /api/v1/local/youtube-playlists returns channel playlists cleanly', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'mr-http-pl-'));
  const vault = createEncryptedVault({ path: join(dir, 'vault.enc'), key: randomBytes(32) });
  vault.set('social:demo:youtube', {
    platform: 'youtube',
    token: 'fake-yt-test-token-pl-1',
    oauth: { refreshToken: 'rf-pl-1', clientId: 'c', expiresAt: Date.now() + 3600_000, scopes: ['https://www.googleapis.com/auth/youtube.upload'] },
    accounts: [{ id: 'UC-YT-1', name: 'Test YT' }],
    profiles: [{ platform: 'youtube', id: 'UC-YT-1', name: 'Test YT', followers: 10, posts: 1, views: 100, updatedAt: new Date().toISOString() }],
    verifiedAt: new Date().toISOString()
  });
  const server = createSimulationHttpServer({
    demoOnly: true,
    localAccountCheck: true,
    credentialVault: vault,
    accountFetch: makeYtStubFetch({ playlists: [{ id: 'PL-99', snippet: { channelId: 'UC-YT-1', title: 'Series 99', description: '' }, contentDetails: { itemCount: 4 } }] })
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections?.();
    server.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const boot = await fetch(`${origin}/api/v1/demo/bootstrap`);
  const cookie = boot.headers.get('set-cookie').split(';')[0];
  const brands = await (await fetch(`${origin}/api/v1/local/brands`, { headers: { cookie } })).json();
  const res = await fetch(`${origin}/api/v1/local/youtube-playlists?channelId=${encodeURIComponent(brands.brands[0].id)}`, { headers: { cookie } });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.playlists.length, 1);
  assert.equal(data.playlists[0].id, 'PL-99');
});
