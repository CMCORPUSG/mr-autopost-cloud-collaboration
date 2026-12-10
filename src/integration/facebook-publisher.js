// Official Native Facebook Meta Graph API v27.0 Publisher — MR AUTOPOST CLOUD
// Supports Reels, Videos, 10-image Carousels (ordered SHA-256 manifest), optional covers,
// native remote scheduling, permission/Live-mode verification, and remote reconciliation.
// Zero Storage: streams original bytes directly to Meta; never stores media or logs tokens.

import { createHash } from 'node:crypto';
import { Readable, Transform } from 'node:stream';
import { carouselDigest, carouselDigestFlexible } from '../core/carousel.js';

const fail = (code, status = 409) => Object.assign(new Error(code), { code, status });
const GRAPH_API = 'https://graph.facebook.com';
const GRAPH_VIDEO_API = 'https://graph-video.facebook.com';
const REQUIRED_PUBLISH_PERMS = Object.freeze(['pages_manage_posts', 'pages_read_engagement']);
const MIN_SCHEDULE_MS = 10 * 60_000; // Meta requires >= 10 minutes in the future
const MAX_REEL_SCHEDULE_MS = 29 * 86400_000;
const MAX_FEED_SCHEDULE_MS = 75 * 86400_000;

function safeMetaUrl(value) {
  let u;
  try { u = new URL(value); } catch { throw fail('UPLOAD_SESSION_INVALID', 502); }
  if (u.protocol !== 'https:' || u.username || u.password || u.port ||
      !/^(?:rupload|graph|graph-video)\.facebook\.com$/i.test(u.hostname)) {
    throw fail('UPLOAD_SESSION_INVALID', 502);
  }
  return u.href;
}

function classifyMetaError(response, detail) {
  const code = detail?.error?.code;
  const subcode = detail?.error?.error_subcode;
  if (response.status === 401 || code === 190) return fail('TOKEN_EXPIRED', 401);
  if (response.status === 429 || [4, 17, 32, 613].includes(code)) return fail('API_RATE_LIMIT', 429);
  if (response.status === 403 || [10, 200, 283].includes(code)) return fail('PUBLISH_SCOPE_MISSING', 403);
  if (code === 100 && subcode === 1363047) return fail('META_APP_DEVELOPMENT_MODE', 403);
  if (response.status >= 500) return fail('PROVIDER_UNAVAILABLE', 502);
  return fail('PROVIDER_REJECTED', 502);
}

async function parseJson(response) {
  try { return await response.json(); } catch { return null; }
}

async function collectAndVerifyStream(stream, expectedBytes, expectedDigest) {
  const hash = createHash('sha256');
  const chunks = [];
  let observed = 0;
  for await (const chunk of stream) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    observed += buf.length;
    if (observed > expectedBytes) throw fail('TRANSFER_LENGTH_MISMATCH', 400);
    hash.update(buf);
    chunks.push(buf);
  }
  if (observed !== expectedBytes) throw fail('TRANSFER_LENGTH_MISMATCH', 400);
  if (expectedDigest && hash.digest('hex') !== expectedDigest.toLowerCase()) {
    throw fail('TRANSFER_DIGEST_MISMATCH', 400);
  }
  return Buffer.concat(chunks, observed);
}

export function createFacebookPublisher({ vault, fetchImpl = globalThis.fetch, now = Date.now, defaultVersion = 'v27.0' } = {}) {
  if (!vault?.get || typeof fetchImpl !== 'function') throw fail('PUBLISHER_CONFIGURATION_INVALID');

  async function resolvePageAuth({ storageChannelId, credentialRef = null, accountId }) {
    const key = credentialRef || `social:${storageChannelId}:facebook`;
    const row = vault.get(key);
    if (!row?.token) throw fail('DESTINATION_NOT_AUTHORIZED', 403);
    const version = /^v\d{1,2}\.0$/.test(row.version ?? '') ? row.version : defaultVersion;

    // 1. Verify official permissions granted on the token
    let permRes;
    try {
      permRes = await fetchImpl(`${GRAPH_API}/${version}/me/permissions`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${row.token}` },
        redirect: 'error',
        signal: AbortSignal.timeout(15000)
      });
    } catch { throw fail('PROVIDER_UNAVAILABLE', 502); }
    const permBody = await parseJson(permRes);
    if (!permRes.ok) throw classifyMetaError(permRes, permBody);
    const granted = (permBody?.data ?? []).filter(r => r.status === 'granted').map(r => r.permission);
    const missing = REQUIRED_PUBLISH_PERMS.filter(p => !granted.includes(p));

    // 2. Resolve Page Access Token & published (Live) status directly from Meta without storing Page Token in logs
    let acctRes;
    try {
      acctRes = await fetchImpl(`${GRAPH_API}/${version}/me/accounts?fields=id%2Cname%2Caccess_token%2Cis_published%2Ctasks&limit=100`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${row.token}` },
        redirect: 'error',
        signal: AbortSignal.timeout(15000)
      });
    } catch { throw fail('PROVIDER_UNAVAILABLE', 502); }
    const acctBody = await parseJson(acctRes);
    if (!acctRes.ok) throw classifyMetaError(acctRes, acctBody);
    const page = (acctBody?.data ?? []).find(p => String(p.id) === String(accountId));
    if (!page) throw fail('DESTINATION_NOT_AUTHORIZED', 403);
    if (!page.access_token) throw fail('PAGE_ACCESS_TOKEN_MISSING', 403);

    return {
      version,
      pageId: String(page.id),
      pageName: String(page.name ?? accountId),
      pageToken: String(page.access_token),
      isPublished: page.is_published !== false,
      permissionsGranted: granted,
      permissionsMissing: missing,
      publishReady: missing.length === 0 && page.is_published !== false
    };
  }

  async function preflight({ storageChannelId, credentialRef = null, accountId }) {
    const auth = await resolvePageAuth({ storageChannelId, credentialRef, accountId });
    return {
      platform: 'facebook',
      accountId: auth.pageId,
      accountName: auth.pageName,
      version: auth.version,
      isPublished: auth.isPublished,
      permissionsGranted: auth.permissionsGranted,
      permissionsMissing: auth.permissionsMissing,
      publishReady: auth.publishReady,
      liveModeWarning: auth.isPublished ? null : 'La página de Facebook aparece como no publicada o en modo desarrollo.'
    };
  }

  function validateScheduleWindow(scheduledFor, format) {
    if (!scheduledFor) return null;
    const ms = new Date(scheduledFor).getTime();
    const maxWindow = format === 'reel' ? MAX_REEL_SCHEDULE_MS : MAX_FEED_SCHEDULE_MS;
    if (!Number.isFinite(ms) || ms <= now() + MIN_SCHEDULE_MS || ms > now() + maxWindow) {
      throw fail('SCHEDULE_OUT_OF_RANGE', 400);
    }
    return Math.floor(ms / 1000);
  }

  async function publishReel({
    storageChannelId, credentialRef = null, accountId,
    title = '', description, scheduledFor = null, stream, byteCount, contentDigest
  }) {
    if (typeof description !== 'string' || !description.trim() || !Number.isSafeInteger(byteCount) || byteCount < 1) {
      throw fail('PUBLISH_PAYLOAD_INVALID', 400);
    }
    const auth = await resolvePageAuth({ storageChannelId, credentialRef, accountId });
    if (auth.permissionsMissing.length > 0) throw fail('PUBLISH_SCOPE_MISSING', 403);
    if (!auth.isPublished) throw fail('META_APP_DEVELOPMENT_MODE', 403);
    const unixTime = validateScheduleWindow(scheduledFor, 'reel');

    // Step 1: Start Reel upload session
    let startRes;
    try {
      startRes = await fetchImpl(`${GRAPH_API}/${auth.version}/${encodeURIComponent(auth.pageId)}/video_reels`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${auth.pageToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ upload_phase: 'start' }),
        redirect: 'error',
        signal: AbortSignal.timeout(30000)
      });
    } catch { throw fail('UPLOAD_INIT_UNCERTAIN', 502); }
    const startBody = await parseJson(startRes);
    if (!startRes.ok) throw classifyMetaError(startRes, startBody);
    const videoId = String(startBody?.video_id ?? '');
    const uploadUrl = safeMetaUrl(startBody?.upload_url);
    if (!videoId) throw fail('UPLOAD_SESSION_INVALID', 502);

    // Step 2: Stream binary directly to Meta rupload while verifying exact byte count & SHA-256 (Zero Storage, no full-video RAM buffer)
    const hash = createHash('sha256');
    let observed = 0;
    const verifier = new Transform({
      transform(chunk, _enc, cb) {
        const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        observed += b.length;
        if (observed > byteCount) {
          cb(fail('TRANSFER_LENGTH_MISMATCH', 400));
          return;
        }
        hash.update(b);
        cb(null, b);
      }
    });
    stream.pipe(verifier);
    let upRes;
    try {
      upRes = await fetchImpl(uploadUrl, {
        method: 'POST',
        headers: {
          Authorization: `OAuth ${auth.pageToken}`,
          offset: '0',
          file_size: String(byteCount),
          'Content-Type': 'application/octet-stream'
        },
        body: verifier,
        duplex: 'half',
        redirect: 'error',
        signal: AbortSignal.timeout(30 * 60_000)
      });
    } catch (err) {
      if (err?.code === 'TRANSFER_LENGTH_MISMATCH') throw err;
      throw fail('UPLOAD_UNCERTAIN', 502);
    }
    if (!verifier.readableEnded) {
      for await (const _chunk of verifier) {
        // Ensure full hash & byte count verification even when fetchImpl is a unit-test stub.
      }
    }
    if (observed !== byteCount) throw fail('TRANSFER_LENGTH_MISMATCH', 400);
    if (contentDigest && hash.digest('hex') !== contentDigest.toLowerCase()) {
      throw fail('TRANSFER_DIGEST_MISMATCH', 400);
    }
    const upBody = await parseJson(upRes);
    if (!upRes.ok || upBody?.success === false) throw classifyMetaError(upRes, upBody);

    // Step 3: Finish & Schedule (or publish)
    const finishParams = new URLSearchParams({
      upload_phase: 'finish',
      video_id: videoId,
      video_state: unixTime ? 'SCHEDULED' : 'PUBLISHED',
      description: description.trim()
    });
    if (typeof title === 'string' && title.trim()) finishParams.set('title', title.trim().slice(0, 255));
    if (unixTime) finishParams.set('scheduled_publish_time', String(unixTime));

    let finRes;
    try {
      finRes = await fetchImpl(`${GRAPH_API}/${auth.version}/${encodeURIComponent(auth.pageId)}/video_reels`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${auth.pageToken}`, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: finishParams,
        redirect: 'error',
        signal: AbortSignal.timeout(30000)
      });
    } catch { throw fail('SCHEDULE_UNCERTAIN', 502); }
    const finBody = await parseJson(finRes);
    if (!finRes.ok || finBody?.success === false) throw classifyMetaError(finRes, finBody);

    return {
      source: 'official_api',
      platform: 'facebook',
      format: 'reel',
      remoteId: String(finBody?.post_id ?? videoId),
      videoId,
      remoteStatus: unixTime ? 'scheduled' : 'published',
      scheduledFor: unixTime ? new Date(unixTime * 1000).toISOString() : null,
      assistedSteps: [
        'Verificar en Meta Business Suite: subtítulos SRT ES-419/EN-US, portada de Reel, etiqueta de IA, permitir remix y compartir en historia pública (controles no expuestos en Graph API video_reels).'
      ],
      observedAt: new Date(now()).toISOString()
    };
  }

  async function publishVideo({
    storageChannelId, credentialRef = null, accountId,
    title = '', description, scheduledFor = null, stream, byteCount, contentDigest
  }) {
    if (typeof description !== 'string' || !description.trim() || !Number.isSafeInteger(byteCount) || byteCount < 1) {
      throw fail('PUBLISH_PAYLOAD_INVALID', 400);
    }
    const auth = await resolvePageAuth({ storageChannelId, credentialRef, accountId });
    if (auth.permissionsMissing.length > 0) throw fail('PUBLISH_SCOPE_MISSING', 403);
    if (!auth.isPublished) throw fail('META_APP_DEVELOPMENT_MODE', 403);
    const unixTime = validateScheduleWindow(scheduledFor, 'video');

    const bytes = await collectAndVerifyStream(stream, byteCount, contentDigest);
    const form = new FormData();
    form.set('description', description.trim());
    if (title?.trim()) form.set('title', title.trim().slice(0, 255));
    if (unixTime) {
      form.set('published', 'false');
      form.set('scheduled_publish_time', String(unixTime));
    } else {
      form.set('published', 'true');
    }
    form.set('source', new Blob([bytes], { type: 'video/mp4' }), 'video.mp4');

    let res;
    try {
      res = await fetchImpl(`${GRAPH_VIDEO_API}/${auth.version}/${encodeURIComponent(auth.pageId)}/videos`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${auth.pageToken}` },
        body: form,
        redirect: 'error',
        signal: AbortSignal.timeout(30 * 60_000)
      });
    } catch { throw fail('UPLOAD_UNCERTAIN', 502); }
    const body = await parseJson(res);
    if (!res.ok || !body?.id) throw classifyMetaError(res, body);

    return {
      source: 'official_api',
      platform: 'facebook',
      format: 'video',
      remoteId: String(body.id),
      remoteStatus: unixTime ? 'scheduled' : 'published',
      scheduledFor: unixTime ? new Date(unixTime * 1000).toISOString() : null,
      observedAt: new Date(now()).toISOString()
    };
  }

  async function publishCarousel({
    storageChannelId, credentialRef = null, accountId,
    description, scheduledFor = null, images = [], expectedCarouselDigest = null
  }) {
    if (typeof description !== 'string' || !description.trim() || !Array.isArray(images) || images.length < 2 || images.length > 35) {
      throw fail('INVALID_CAROUSEL', 400);
    }
    const auth = await resolvePageAuth({ storageChannelId, credentialRef, accountId });
    if (auth.permissionsMissing.length > 0) throw fail('PUBLISH_SCOPE_MISSING', 403);
    if (!auth.isPublished) throw fail('META_APP_DEVELOPMENT_MODE', 403);
    const unixTime = validateScheduleWindow(scheduledFor, 'carousel');

    // Verify SHA-256 ordered manifest of all carousel images before uploading any byte
    const verifiedBuffers = [];
    const digests = [];
    for (const img of images) {
      const buf = Buffer.isBuffer(img.bytes)
        ? img.bytes
        : await collectAndVerifyStream(img.stream instanceof Readable ? img.stream : Readable.from([img.bytes]), img.byteCount, img.digest);
      const actual = createHash('sha256').update(buf).digest('hex');
      if (img.digest && actual !== img.digest.toLowerCase()) throw fail('TRANSFER_DIGEST_MISMATCH', 400);
      digests.push(actual);
      verifiedBuffers.push({ buf, mimeType: img.mimeType || 'image/jpeg' });
    }
    const computedManifest = digests.length === 10
      ? carouselDigest(digests)
      : carouselDigestFlexible(digests, { min: 2, max: 35 });
    if (expectedCarouselDigest) {
      const exp = expectedCarouselDigest.toLowerCase();
      const flex = carouselDigestFlexible(digests, { min: 2, max: 35 });
      if (computedManifest !== exp && flex !== exp) {
        throw fail('CAROUSEL_MANIFEST_MISMATCH', 400);
      }
    }

    // Upload each of the 10 photos unpublished directly to Meta
    const mediaFbids = [];
    for (let i = 0; i < verifiedBuffers.length; i++) {
      const form = new FormData();
      form.set('published', 'false');
      form.set('temporary', 'true');
      form.set('source', new Blob([verifiedBuffers[i].buf], { type: verifiedBuffers[i].mimeType }), `slide-${i + 1}.jpg`);
      let pRes;
      try {
        pRes = await fetchImpl(`${GRAPH_API}/${auth.version}/${encodeURIComponent(auth.pageId)}/photos`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${auth.pageToken}` },
          body: form,
          redirect: 'error',
          signal: AbortSignal.timeout(60000)
        });
      } catch { throw fail('UPLOAD_UNCERTAIN', 502); }
      const pBody = await parseJson(pRes);
      if (!pRes.ok || !pBody?.id) throw classifyMetaError(pRes, pBody);
      mediaFbids.push(String(pBody.id));
    }

    // Create scheduled (or immediate) multi-photo feed post
    const feedParams = new URLSearchParams({ message: description.trim() });
    mediaFbids.forEach((id, idx) => feedParams.set(`attached_media[${idx}]`, JSON.stringify({ media_fbid: id })));
    if (unixTime) {
      feedParams.set('published', 'false');
      feedParams.set('scheduled_publish_time', String(unixTime));
    } else {
      feedParams.set('published', 'true');
    }

    let feedRes;
    try {
      feedRes = await fetchImpl(`${GRAPH_API}/${auth.version}/${encodeURIComponent(auth.pageId)}/feed`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${auth.pageToken}`, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: feedParams,
        redirect: 'error',
        signal: AbortSignal.timeout(30000)
      });
    } catch { throw fail('SCHEDULE_UNCERTAIN', 502); }
    const feedBody = await parseJson(feedRes);
    if (!feedRes.ok || !feedBody?.id) throw classifyMetaError(feedRes, feedBody);

    return {
      source: 'official_api',
      platform: 'facebook',
      format: 'carousel',
      remoteId: String(feedBody.id),
      carouselDigest: computedManifest,
      remoteStatus: unixTime ? 'scheduled' : 'published',
      scheduledFor: unixTime ? new Date(unixTime * 1000).toISOString() : null,
      observedAt: new Date(now()).toISOString()
    };
  }

  async function observe({ storageChannelId, credentialRef = null, accountId, remoteId }) {
    const auth = await resolvePageAuth({ storageChannelId, credentialRef, accountId });
    let res;
    try {
      res = await fetchImpl(`${GRAPH_API}/${auth.version}/${encodeURIComponent(remoteId)}?fields=id%2Cis_published%2Cscheduled_publish_time%2Cpermalink_url`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${auth.pageToken}` },
        redirect: 'error',
        signal: AbortSignal.timeout(15000)
      });
    } catch { throw fail('REMOTE_STATUS_UNCERTAIN', 502); }
    const body = await parseJson(res);
    if (!res.ok || !body?.id) throw classifyMetaError(res, body);
    const remoteStatus = body.is_published === true
      ? 'published'
      : body.scheduled_publish_time ? 'scheduled' : 'transferred';
    return {
      source: 'official_api',
      remoteId: String(body.id),
      remoteStatus,
      permalinkUrl: typeof body.permalink_url === 'string' ? body.permalink_url : null,
      scheduledFor: body.scheduled_publish_time ? new Date(Number(body.scheduled_publish_time) * 1000).toISOString() : null,
      observedAt: new Date(now()).toISOString()
    };
  }

  return { preflight, publishReel, publishVideo, publishCarousel, observe };
}
