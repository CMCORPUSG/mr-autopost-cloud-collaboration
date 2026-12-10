// Official Zernio API v2 Shared Adapter (Instagram & TikTok) — MR AUTOPOST CLOUD
// Endpoints verified against Zernio official documentation:
// - Accounts & Posts: https://api.zernio.com/v2/accounts , /v2/posts
// - Media Presign (single-use under ZCR): POST https://api.zernio.com/v1/media/presign + PUT uploadUrl
// - Zero Content Retention check: GET https://api.zernio.com/v1/content-retention
// - TikTok Creator Info preflight: GET https://api.zernio.com/v1/accounts/{accountId}/tiktok/creator-info
// Never stores media locally, never reuses single-use publicUrls, never reports Creator Inbox/draft as published.

import { createHash } from 'node:crypto';
import { Transform } from 'node:stream';
import { carouselDigest, carouselDigestFlexible } from '../core/carousel.js';

const fail = (code, status = 409) => Object.assign(new Error(code), { code, status });
const API_V2 = 'https://api.zernio.com/v2';
const API_V1 = 'https://api.zernio.com/v1';
const ZERNIO_VAULT_KEY = 'zernio:config:v1';
const ZERNIO_CONSUMED_URLS_KEY = 'zernio:consumed-urls:v1';
const SUPPORTED_PLATFORMS = new Set(['instagram', 'tiktok']);

function safeUploadUrl(value) {
  let u;
  try { u = new URL(value); } catch { throw fail('UPLOAD_SESSION_INVALID', 502); }
  if (u.protocol !== 'https:' || u.username || u.password) throw fail('UPLOAD_SESSION_INVALID', 502);
  return u.href;
}

function classifyZernioError(response, detail) {
  if (response.status === 401 || response.status === 403) return fail('ZERNIO_AUTH_OR_PERMISSION_FAILED', response.status);
  if (response.status === 429) {
    const retryAfter = response.headers?.get?.('retry-after');
    return Object.assign(fail('API_RATE_LIMIT', 429), { retryAfter: retryAfter ? Number(retryAfter) : null });
  }
  if (response.status === 402) return fail('ZERNIO_PLAN_LIMIT_REACHED', 402);
  if (response.status >= 500) return fail('PROVIDER_UNAVAILABLE', 502);
  const code = typeof detail?.code === 'string' && /^[A-Z0-9_]{2,64}$/.test(detail.code) ? detail.code : 'PROVIDER_REJECTED';
  return fail(code, 502);
}

async function parseJson(response) {
  try { return await response.json(); } catch { return null; }
}

export function createZernioPublisher({ vault, fetchImpl = globalThis.fetch, now = Date.now } = {}) {
  if (!vault?.get || !vault?.set || typeof fetchImpl !== 'function') {
    throw fail('PUBLISHER_CONFIGURATION_INVALID');
  }

  // Tracks single-use publicUrls in memory + encrypted vault hash ring buffer so URLs are never reused across restarts.
  const consumedUrls = new Set();
  function isUrlConsumed(publicUrl) {
    if (consumedUrls.has(publicUrl)) return true;
    const digest = createHash('sha256').update(String(publicUrl)).digest('hex');
    const saved = vault.get(ZERNIO_CONSUMED_URLS_KEY);
    return Array.isArray(saved) && saved.includes(digest);
  }
  function markUrlConsumed(publicUrl) {
    consumedUrls.add(publicUrl);
    const digest = createHash('sha256').update(String(publicUrl)).digest('hex');
    try {
      const prev = Array.isArray(vault.get(ZERNIO_CONSUMED_URLS_KEY)) ? vault.get(ZERNIO_CONSUMED_URLS_KEY) : [];
      if (!prev.includes(digest)) {
        vault.set(ZERNIO_CONSUMED_URLS_KEY, [...prev.slice(-199), digest]);
      }
    } catch {}
  }

  function readConfig() {
    return vault.get(ZERNIO_VAULT_KEY) ?? null;
  }

  function requireApiKey() {
    const cfg = readConfig();
    if (!cfg?.apiKey || typeof cfg.apiKey !== 'string') throw fail('ZERNIO_NOT_CONFIGURED', 403);
    return cfg;
  }

  async function apiRequest(url, { apiKey, method = 'GET', body = undefined, timeoutMs = 20000 } = {}) {
    let response;
    try {
      response = await fetchImpl(url, {
        method,
        headers: {
          Authorization: `Bearer ${apiKey}`,
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {})
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs)
      });
    } catch {
      throw fail('PROVIDER_UNAVAILABLE', 502);
    }
    const detail = await parseJson(response);
    if (!response.ok) throw classifyZernioError(response, detail);
    return detail;
  }

  async function verifyZeroContentRetention(apiKey) {
    const data = await apiRequest(`${API_V1}/content-retention`, { apiKey });
    const mode = String(data?.mode ?? data?.effectiveContentRetention ?? 'unknown').toLowerCase();
    const active = mode === 'none' || data?.zeroContentRetention === true || data?.effectiveContentRetention === 'none';
    return {
      active,
      mode: active ? 'none' : mode,
      profileIds: Array.isArray(data?.profileIds) ? data.profileIds.map(String) : [],
      verifiedAt: new Date(now()).toISOString()
    };
  }

  const metricNumber=v=>v===null||v===undefined||v===''||typeof v==='boolean'?null:Number.isFinite(Number(v))&&Number(v)>=0?Number(v):null;
  async function fetchAccounts(apiKey) {
    const data = await apiRequest(`${API_V2}/accounts`, { apiKey });
    const raw = Array.isArray(data?.accounts) ? data.accounts : (Array.isArray(data?.data) ? data.data : (Array.isArray(data) ? data : []));
    const accounts = [];
    for (const item of raw) {
      const platform = String(item?.platform ?? '').toLowerCase();
      if (!SUPPORTED_PLATFORMS.has(platform)) continue;
      const id = String(item?.id ?? item?._id ?? '');
      if (!id) continue;
      let avatarUrl=typeof item?.profilePicture==='string'?item.profilePicture:typeof item?.avatarUrl==='string'?item.avatarUrl:null;
      // Creator info is documented and scoped to this authorized TikTok account.
      // Do not query analytics add-ons or activate billing.
      if(platform==='tiktok'&&item?.isActive!==false&&item?.status!=='disconnected'){
        try {
          const info=await apiRequest(`${API_V1}/accounts/${encodeURIComponent(id)}/tiktok/creator-info`,{apiKey});
          const photo=info?.creator?.avatarUrl;
          if(typeof photo==='string'&&photo.startsWith('https://'))avatarUrl=photo;
        }catch{}
      }
      accounts.push({
        platform,
        id,
        profileId: item?.profileId ? String(item.profileId) : null,
        name: String(item?.displayName ?? item?.name ?? item?.username ?? id),
        username: item?.username ? (String(item.username).startsWith('@') ? String(item.username) : `@${item.username}`) : null,
        avatarUrl,
        followers: metricNumber(item?.followersCount ?? item?.followers),
        posts: metricNumber(item?.postsCount ?? item?.mediaCount),
        views: null,
        isActive: item?.isActive !== false && item?.status !== 'disconnected',
        effectiveContentRetention: item?.effectiveContentRetention ?? null,
        updatedAt: new Date(now()).toISOString()
      });
    }
    return {
      accounts,
      plan: data?.plan ?? data?.meta?.plan ?? 'free',
      accountLimit: Number.isFinite(Number(data?.accountLimit ?? data?.meta?.accountLimit)) ? Number(data?.accountLimit ?? data?.meta?.accountLimit) : 2
    };
  }

  async function connect({ apiKey, tempStorageConsent = false } = {}) {
    if (typeof apiKey !== 'string' || apiKey.trim().length < 10 || apiKey.length > 4096 || /[\s\x00-\x1f]/.test(apiKey)) {
      throw fail('INVALID_ZERNIO_API_KEY', 400);
    }
    const cleanKey = apiKey.trim();
    const [zcr, acctInfo] = await Promise.all([
      verifyZeroContentRetention(cleanKey),
      fetchAccounts(cleanKey)
    ]);

    const nowIso = new Date(now()).toISOString();
    const nextCfg = {
      apiKey: cleanKey,
      connectedAt: readConfig()?.connectedAt ?? nowIso,
      verifiedAt: nowIso,
      tempStorageConsent: tempStorageConsent === true,
      zeroContentRetention: zcr,
      plan: acctInfo.plan,
      accountLimit: acctInfo.accountLimit,
      accounts: acctInfo.accounts
    };
    vault.set(ZERNIO_VAULT_KEY, nextCfg);
    return getPublicStatus();
  }

  function setTempStorageConsent(consented) {
    const cfg = requireApiKey();
    const next = { ...cfg, tempStorageConsent: consented === true, consentUpdatedAt: new Date(now()).toISOString() };
    vault.set(ZERNIO_VAULT_KEY, next);
    return getPublicStatus();
  }

  function disconnect() {
    vault.remove(ZERNIO_VAULT_KEY);
    return { connected: false, accounts: [], zeroContentRetention: null };
  }

  async function refreshStatus() {
    const cfg = requireApiKey();
    const [zcr, acctInfo] = await Promise.all([
      verifyZeroContentRetention(cfg.apiKey),
      fetchAccounts(cfg.apiKey)
    ]);
    const next = {
      ...cfg,
      verifiedAt: new Date(now()).toISOString(),
      zeroContentRetention: zcr,
      plan: acctInfo.plan,
      accountLimit: acctInfo.accountLimit,
      accounts: acctInfo.accounts
    };
    vault.set(ZERNIO_VAULT_KEY, next);
    return getPublicStatus();
  }

  function getPublicStatus() {
    const cfg = readConfig();
    if (!cfg) {
      return {
        connected: false,
        plan: 'free',
        accountLimit: 2,
        accountsUsed: 0,
        tempStorageConsent: false,
        zeroContentRetention: { active: false, mode: 'unknown', verifiedAt: null },
        accounts: [],
        verifiedAt: null
      };
    }
    return {
      connected: true,
      plan: cfg.plan ?? 'free',
      accountLimit: cfg.accountLimit ?? 2,
      accountsUsed: (cfg.accounts ?? []).length,
      tempStorageConsent: cfg.tempStorageConsent === true,
      zeroContentRetention: cfg.zeroContentRetention ?? { active: false, mode: 'unknown', verifiedAt: null },
      accounts: (cfg.accounts ?? []).map(a => ({ ...a })),
      connectedAt: cfg.connectedAt ?? null,
      verifiedAt: cfg.verifiedAt ?? null
    };
  }

  async function getTikTokCreatorInfo(accountId) {
    const cfg = requireApiKey();
    const data = await apiRequest(`${API_V1}/accounts/${encodeURIComponent(accountId)}/tiktok/creator-info`, { apiKey: cfg.apiKey });
    return {
      accountId: String(accountId),
      privacyLevels: Array.isArray(data?.privacyLevels ?? data?.privacy_level_options) ? (data?.privacyLevels ?? data?.privacy_level_options) : [],
      commentDisabled: Boolean(data?.commentDisabled ?? data?.comment_disabled),
      duetDisabled: Boolean(data?.duetDisabled ?? data?.duet_disabled),
      stitchDisabled: Boolean(data?.stitchDisabled ?? data?.stitch_disabled),
      maxVideoDurationSec: Number.isFinite(Number(data?.maxVideoDurationSec ?? data?.max_video_post_duration_sec))
        ? Number(data?.maxVideoDurationSec ?? data?.max_video_post_duration_sec)
        : null,
      postingLimits: data?.postingLimits ?? null,
      observedAt: new Date(now()).toISOString()
    };
  }

  async function uploadSingleUseAsset({ filename, contentType, bytes = null, stream = null, byteCount = null, expectedDigest = null }) {
    const cfg = requireApiKey();
    if (!cfg.tempStorageConsent) throw fail('ZERNIO_TEMP_STORAGE_CONSENT_REQUIRED', 403);
    if (!cfg.zeroContentRetention?.active) throw fail('ZERNIO_ZERO_RETENTION_REQUIRED', 403);

    const hasStream = stream && typeof stream[Symbol.asyncIterator] === 'function';
    const buf = !hasStream && bytes !== null ? (Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes)) : null;
    const expectedLen = hasStream ? Number(byteCount) : (buf?.length ?? 0);
    if (!Number.isSafeInteger(expectedLen) || expectedLen < 1) throw fail('PUBLISH_PAYLOAD_INVALID', 400);
    if (buf && expectedDigest) {
      const actual = createHash('sha256').update(buf).digest('hex');
      if (actual !== expectedDigest.toLowerCase()) throw fail('TRANSFER_DIGEST_MISMATCH', 400);
    }

    // Step 1: Presign via verified v1 endpoint
    const presign = await apiRequest(`${API_V1}/media/presign`, {
      apiKey: cfg.apiKey,
      method: 'POST',
      body: { filename: String(filename || 'asset.bin'), contentType: String(contentType) }
    });
    const uploadUrl = safeUploadUrl(presign?.uploadUrl);
    const publicUrl = safeUploadUrl(presign?.publicUrl);
    if (isUrlConsumed(publicUrl)) throw fail('ZERNIO_SINGLE_USE_URL_REUSED', 409);

    // Step 2: Direct PUT of original bytes or stream to presigned URL (Zero Storage on disk!)
    let observed = 0;
    const hash = hasStream ? createHash('sha256') : null;
    let bodyToSend = buf;
    let verifier = null;
    if (hasStream) {
      verifier = new Transform({
        transform(chunk, _enc, cb) {
          const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          observed += b.length;
          if (observed > expectedLen) {
            cb(fail('TRANSFER_LENGTH_MISMATCH', 400));
            return;
          }
          hash.update(b);
          cb(null, b);
        }
      });
      stream.pipe(verifier);
      bodyToSend = verifier;
    }

    let putRes;
    try {
      putRes = await fetchImpl(uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Type': String(contentType), 'Content-Length': String(expectedLen) },
        body: bodyToSend,
        ...(hasStream ? { duplex: 'half' } : {}),
        redirect: 'error',
        signal: AbortSignal.timeout(30 * 60_000)
      });
    } catch (err) {
      if (err?.code === 'TRANSFER_LENGTH_MISMATCH') throw err;
      throw fail('UPLOAD_UNCERTAIN', 502);
    }
    if (verifier && !verifier.readableEnded) {
      for await (const _chunk of verifier) {
        // Ensure stream is fully drained and hashed even when fetchImpl is a unit-test stub.
      }
    }
    if (!putRes.ok) throw classifyZernioError(putRes, null);
    if (hasStream) {
      if (observed !== expectedLen) throw fail('TRANSFER_LENGTH_MISMATCH', 400);
      if (expectedDigest && hash.digest('hex') !== expectedDigest.toLowerCase()) {
        throw fail('TRANSFER_DIGEST_MISMATCH', 400);
      }
    }

    return { publicUrl, byteCount: expectedLen };
  }

  function validateTikTokSettings(tiktokSettings, creatorInfo) {
    if (!tiktokSettings || typeof tiktokSettings !== 'object') throw fail('TIKTOK_SETTINGS_REQUIRED', 400);
    if (tiktokSettings.content_preview_confirmed !== true || tiktokSettings.express_consent_given !== true) {
      throw fail('TIKTOK_CONSENT_REQUIRED', 400);
    }
    const allowedLevels = creatorInfo?.privacyLevels ?? [];
    if (!tiktokSettings.privacy_level || (allowedLevels.length > 0 && !allowedLevels.includes(tiktokSettings.privacy_level))) {
      throw fail('TIKTOK_PRIVACY_LEVEL_INVALID', 400);
    }
    if (typeof tiktokSettings.allow_comment !== 'boolean' || typeof tiktokSettings.allow_duet !== 'boolean' || typeof tiktokSettings.allow_stitch !== 'boolean') {
      throw fail('TIKTOK_INTERACTION_FLAGS_REQUIRED', 400);
    }
    return {
      privacy_level: tiktokSettings.privacy_level,
      allow_comment: creatorInfo?.commentDisabled ? false : tiktokSettings.allow_comment,
      allow_duet: creatorInfo?.duetDisabled ? false : tiktokSettings.allow_duet,
      allow_stitch: creatorInfo?.stitchDisabled ? false : tiktokSettings.allow_stitch,
      content_preview_confirmed: true,
      express_consent_given: true,
      ...(typeof tiktokSettings.commercial_content_type === 'string' ? { commercial_content_type: tiktokSettings.commercial_content_type } : {}),
      ...(typeof tiktokSettings.is_aigc === 'boolean' ? { is_aigc: tiktokSettings.is_aigc } : {})
    };
  }

  async function publishOrSchedule({
    platform, accountId, format, content, scheduledFor = null,
    assets = [], expectedCarouselDigest = null, coverAsset = null, tiktokSettings = null
  }) {
    if (!SUPPORTED_PLATFORMS.has(platform)) throw fail('PLATFORM_NOT_SUPPORTED', 400);
    if (typeof content !== 'string' || !content.trim() || !Array.isArray(assets) || !assets.length) {
      throw fail('PUBLISH_PAYLOAD_INVALID', 400);
    }
    const cfg = requireApiKey();
    if (!cfg.tempStorageConsent) throw fail('ZERNIO_TEMP_STORAGE_CONSENT_REQUIRED', 403);

    // Re-verify Zero Content Retention before uploading any media!
    const zcr = await verifyZeroContentRetention(cfg.apiKey);
    if (!zcr.active) throw fail('ZERNIO_ZERO_RETENTION_REQUIRED', 403);

    // Verify account exists and is active in Zernio
    const acct = (cfg.accounts ?? []).find(a => a.platform === platform && a.id === String(accountId));
    if (!acct || !acct.isActive) throw fail('DESTINATION_NOT_AUTHORIZED', 403);

    // For TikTok, always fetch creator-info and enforce explicit privacy & consent settings
    let validatedTikTok = null;
    if (platform === 'tiktok') {
      const creatorInfo = await getTikTokCreatorInfo(accountId);
      validatedTikTok = validateTikTokSettings(tiktokSettings, creatorInfo);
      const maxDur = Number(creatorInfo?.maxVideoDurationSec);
      if (Number.isFinite(maxDur) && maxDur > 0) {
        const videoAsset = assets.find((a) => a.type === 'video' || (a.mimeType && a.mimeType.startsWith('video/')));
        const dur = Number(videoAsset?.durationSec);
        if (Number.isFinite(dur) && dur > maxDur) {
          throw fail('TIKTOK_VIDEO_DURATION_EXCEEDED', 400);
        }
      }
    }

    // If carousel, verify ordered SHA-256 manifest (Instagram: 2..10, TikTok: 2..35)
    let manifestDigest = null;
    if (format === 'carousel') {
      const maxSlides = platform === 'instagram' ? 10 : 35;
      if (assets.length < 2 || assets.length > maxSlides) throw fail('INVALID_CAROUSEL', 400);
      const digests = assets.map(a => createHash('sha256').update(Buffer.isBuffer(a.bytes) ? a.bytes : Buffer.from(a.bytes)).digest('hex'));
      manifestDigest = digests.length === 10
        ? carouselDigest(digests)
        : carouselDigestFlexible(digests, { min: 2, max: maxSlides });
      if (expectedCarouselDigest) {
        const exp = expectedCarouselDigest.toLowerCase();
        const flex = carouselDigestFlexible(digests, { min: 2, max: maxSlides });
        if (manifestDigest !== exp && flex !== exp) {
          throw fail('CAROUSEL_MANIFEST_MISMATCH', 400);
        }
      }
    }

    // Upload each asset via single-use presign + PUT
    const mediaItems = [];
    for (let i = 0; i < assets.length; i++) {
      const a = assets[i];
      const up = await uploadSingleUseAsset({
        filename: a.filename || (a.type === 'video' ? 'video.mp4' : `slide-${i + 1}.jpg`),
        contentType: a.mimeType || (a.type === 'video' ? 'video/mp4' : 'image/jpeg'),
        bytes: a.bytes ?? null,
        stream: a.stream ?? null,
        byteCount: a.byteCount ?? null,
        expectedDigest: a.digest ?? null
      });
      markUrlConsumed(up.publicUrl); // Single-use enforcement!
      mediaItems.push({ type: a.type === 'video' ? 'video' : 'image', url: up.publicUrl });
    }

    let coverUrl = null;
    if (coverAsset?.bytes) {
      const cov = await uploadSingleUseAsset({
        filename: coverAsset.filename || 'cover.jpg',
        contentType: coverAsset.mimeType || 'image/jpeg',
        bytes: coverAsset.bytes,
        expectedDigest: coverAsset.digest ?? null
      });
      markUrlConsumed(cov.publicUrl);
      coverUrl = cov.publicUrl;
    }

    const platformEntry = {
      platform,
      accountId: String(accountId),
      ...(coverUrl ? { platformSpecificData: { coverImageUrl: coverUrl } } : {})
    };
    const payload = {
      content: content.trim(),
      ...(scheduledFor ? { scheduledFor: new Date(scheduledFor).toISOString() } : {}),
      mediaItems,
      platforms: [platformEntry],
      ...(validatedTikTok ? { tiktokSettings: validatedTikTok } : {})
    };

    const res = await apiRequest(`${API_V2}/posts`, { apiKey: cfg.apiKey, method: 'POST', body: payload, timeoutMs: 30000 });
    const postId = String(res?.id ?? res?.post?.id ?? res?._id ?? '');
    if (!postId) throw fail('PROVIDER_RESPONSE_INVALID', 502);

    const rawStatus = String(res?.status ?? res?.post?.status ?? '').toLowerCase();
    // NEVER report draft or Creator Inbox as published!
    const remoteStatus = rawStatus === 'published'
      ? 'published'
      : rawStatus === 'scheduled'
        ? 'scheduled'
        : ['draft', 'creator_inbox', 'inbox'].includes(rawStatus)
          ? 'creator_inbox_pending'
          : (scheduledFor ? 'scheduled' : 'transferred');

    return {
      source: 'official_api',
      provider: 'zernio',
      platform,
      format,
      remoteId: postId,
      remoteStatus,
      isPublicPublished: remoteStatus === 'published',
      carouselDigest: manifestDigest,
      scheduledFor: scheduledFor ? new Date(scheduledFor).toISOString() : null,
      observedAt: new Date(now()).toISOString()
    };
  }

  async function observe({ remoteId }) {
    const cfg = requireApiKey();
    const res = await apiRequest(`${API_V2}/posts/${encodeURIComponent(remoteId)}`, { apiKey: cfg.apiKey });
    const post = res?.post ?? res;
    const rawStatus = String(post?.status ?? '').toLowerCase();
    // Strictly distinguish Creator Inbox / draft from actual public publication
    const remoteStatus = rawStatus === 'published'
      ? 'published'
      : rawStatus === 'scheduled'
        ? 'scheduled'
        : ['draft', 'creator_inbox', 'inbox'].includes(rawStatus)
          ? 'creator_inbox_pending'
          : rawStatus === 'failed'
            ? 'failed'
            : 'transferred';
    const platformResult = Array.isArray(post?.platforms) ? post.platforms[0] : null;
    return {
      source: 'official_api',
      provider: 'zernio',
      remoteId: String(post?.id ?? post?._id ?? remoteId),
      remoteStatus,
      isPublicPublished: remoteStatus === 'published',
      permalinkUrl: platformResult?.platformPostUrl ?? post?.platformPostUrl ?? null,
      platformPostId: platformResult?.platformPostId ?? null,
      scheduledFor: post?.scheduledFor ?? null,
      observedAt: new Date(now()).toISOString()
    };
  }

  return {
    connect,
    disconnect,
    refreshStatus,
    getPublicStatus,
    setTempStorageConsent,
    verifyZeroContentRetention,
    getTikTokCreatorInfo,
    uploadSingleUseAsset,
    publishOrSchedule,
    observe
  };
}
