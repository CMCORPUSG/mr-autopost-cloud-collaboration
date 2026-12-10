import { Readable } from 'node:stream';
import { refreshGoogleAccount, GOOGLE_REFRESH_MARGIN_MS } from './local-google-oauth.js';
import { verifyLocalAccount } from './local-account-check.js';

const fail = (code, status = 409) => Object.assign(new Error(code), { code, status });
const uploadScope = 'https://www.googleapis.com/auth/youtube.upload';
const captionScope = 'https://www.googleapis.com/auth/youtube.force-ssl';
const API = 'https://youtube.googleapis.com';

function sanitizeTags(tags) {
  if (!Array.isArray(tags)) return [];
  const out = [];
  const seen = new Set();
  let total = 0;
  for (const raw of tags) {
    if (typeof raw !== 'string') continue;
    const clean = raw.replace(/[<>]/g, '').trim().slice(0, 60);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    if (total + clean.length + (out.length ? 1 : 0) > 480) break;
    seen.add(key);
    out.push(clean);
    total += clean.length + (out.length > 1 ? 1 : 0);
  }
  return out;
}

export function matchYoutubePlaylist(playlists = [], { title = '', description = '', tags = [], code = '', channelHistory = [], policy = 'review' } = {}) {
  if (!Array.isArray(playlists) || !playlists.length) {
    return { matched: false, playlistId: null, title: null, score: 0, needsReview: policy !== 'skip', reason: 'NO_PLAYLISTS_AVAILABLE' };
  }
  const haystack = [title, description, ...(Array.isArray(tags) ? tags : [])].join(' ').toLowerCase();
  const codeNorm = String(code || '').trim().toLowerCase();
  const historyMap = new Map();
  for (const h of Array.isArray(channelHistory) ? channelHistory : []) {
    if (h?.playlistId && Number.isFinite(h.count)) historyMap.set(h.playlistId, h.count);
  }
  let best = null;
  let runnerUp = 0;
  for (const pl of playlists) {
    const plId = String(pl?.id || '').trim();
    const plTitle = String(pl?.title || '').trim();
    if (!plId || !plTitle) continue;
    let score = 0;
    const plLower = plTitle.toLowerCase();
    const plWords = plLower.split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3);
    if (codeNorm && plLower.includes(codeNorm)) score += 60;
    if (haystack.includes(plLower)) score += 40;
    for (const w of plWords) {
      if (haystack.includes(w)) score += 12;
    }
    const plDesc = String(pl?.description || '').toLowerCase();
    for (const t of Array.isArray(tags) ? tags : []) {
      const tl = String(t || '').toLowerCase();
      if (tl.length >= 3 && (plLower.includes(tl) || plDesc.includes(tl))) score += 15;
    }
    if (historyMap.has(plId)) score += Math.min(20, historyMap.get(plId) * 3);
    if (!best || score > best.score) {
      runnerUp = best ? best.score : 0;
      best = { playlistId: plId, title: plTitle, score };
    } else if (score > runnerUp) {
      runnerUp = score;
    }
  }
  const confident = Boolean(best && best.score >= 24 && best.score - runnerUp >= 8);
  if (confident) {
    return { matched: true, playlistId: best.playlistId, title: best.title, score: best.score, needsReview: false, reason: 'MATCHED' };
  }
  return {
    matched: false,
    playlistId: policy === 'default_first' ? (best?.playlistId ?? playlists[0]?.id ?? null) : null,
    title: policy === 'default_first' ? (best?.title ?? playlists[0]?.title ?? null) : null,
    score: best?.score ?? 0,
    needsReview: policy !== 'skip' && policy !== 'default_first',
    reason: 'LOW_CONFIDENCE_NO_INVENTED_PLAYLIST'
  };
}

function safeSession(value) {
  let url;
  try { url = new URL(value); } catch { throw fail('UPLOAD_SESSION_INVALID'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.port ||
      !['www.googleapis.com', 'youtube.googleapis.com'].includes(url.hostname) ||
      !url.pathname.startsWith('/upload/youtube/v3/videos')) throw fail('UPLOAD_SESSION_INVALID');
  return url.href;
}

function classify(response) {
  if (response.status === 401) return fail('TOKEN_EXPIRED', 401);
  if (response.status === 403) return fail('PERMISSIONS_OR_QUOTA', 403);
  if (response.status === 429) return fail('API_RATE_LIMIT', 429);
  if (response.status >= 500) return fail('PROVIDER_UNAVAILABLE', 502);
  return fail('PROVIDER_REJECTED', 502);
}

async function json(response) {
  try { return await response.json(); } catch { throw fail('PROVIDER_RESPONSE_INVALID', 502); }
}

export function createYoutubePublisher({ vault, fetchImpl = globalThis.fetch, now = Date.now } = {}) {
  if (!vault?.get || !vault?.set || typeof fetchImpl !== 'function') throw fail('PUBLISHER_CONFIGURATION_INVALID');
  async function credential({ storageChannelId, credentialRef = null, accountId, captions = false }) {
    const key = credentialRef || `social:${storageChannelId}:youtube`;
    let row = vault.get(key);
    if (!row?.oauth || !row.accounts?.some(a => a.id === accountId)) throw fail('DESTINATION_NOT_AUTHORIZED', 403);
    if (row.oauth.expiresAt - now() < GOOGLE_REFRESH_MARGIN_MS) {
      row = await refreshGoogleAccount(row, fetchImpl, now);
      vault.set(key, row);
    }
    const scopes = row.oauth.scopes ?? [];
    if (!scopes.includes(uploadScope) || (captions && !scopes.includes(captionScope))) throw fail('PUBLISH_SCOPE_MISSING', 403);
    const checked = await verifyLocalAccount({ platform: 'youtube', token: row.token }, fetchImpl);
    if (!checked.accounts.some(a => a.id === accountId)) throw fail('DESTINATION_NOT_AUTHORIZED', 403);
    return row.token;
  }

  async function begin({ storageChannelId, credentialRef = null, accountId, title, description, byteCount, mimeType,
    audienceMadeForKids, containsSyntheticMedia, tags = null, defaultLanguage = null, defaultAudioLanguage = null,
    categoryId = null, hasPaidProductPlacement = null, sessionKey }) {
    if (!Number.isSafeInteger(byteCount) || byteCount < 1 || !['video/mp4', 'video/quicktime'].includes(mimeType) ||
        typeof title !== 'string' || !title.trim() || title.length > 100 || typeof description !== 'string' ||
        Buffer.byteLength(description,'utf8') > 5000 || typeof audienceMadeForKids !== 'boolean' ||
        typeof containsSyntheticMedia !== 'boolean')
      throw fail('PUBLISH_PAYLOAD_INVALID', 400);
    const token = await credential({ storageChannelId, credentialRef, accountId });
    const cleanTags = sanitizeTags(tags);
    const snippet = { title, description };
    if (cleanTags.length) snippet.tags = cleanTags;
    if (typeof defaultLanguage === 'string' && /^[a-z]{2}(?:-[A-Z]{2})?$/.test(defaultLanguage)) {
      snippet.defaultLanguage = defaultLanguage;
    }
    if (typeof defaultAudioLanguage === 'string' && /^[a-z]{2}(?:-[A-Z]{2})?$/.test(defaultAudioLanguage)) {
      snippet.defaultAudioLanguage = defaultAudioLanguage;
    }
    if (typeof categoryId === 'string' && /^\d{1,4}$/.test(categoryId)) {
      snippet.categoryId = categoryId;
    }
    const status = { privacyStatus: 'private', selfDeclaredMadeForKids: audienceMadeForKids, containsSyntheticMedia };
    const payload = { snippet, status };
    const parts = ['snippet', 'status'];
    if (typeof hasPaidProductPlacement === 'boolean') {
      payload.paidProductPlacementDetails = { hasPaidProductPlacement };
      parts.push('paidProductPlacementDetails');
    }
    let response;
    try {
      response = await fetchImpl(`${API}/upload/youtube/v3/videos?uploadType=resumable&part=${encodeURIComponent(parts.join(','))}`, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30000),
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json; charset=UTF-8',
          'X-Upload-Content-Type': mimeType, 'X-Upload-Content-Length': String(byteCount) },
        body: JSON.stringify(payload)
      });
    } catch { throw fail('UPLOAD_INIT_UNCERTAIN', 502); }
    if (!response.ok) throw classify(response);
    const location = safeSession(response.headers.get('location'));
    vault.set(`publish:upload:${sessionKey}`, { location, accountId, storageChannelId, credentialRef: credentialRef || `social:${storageChannelId}:youtube`, byteCount, mimeType });
    return { sessionStored: true };
  }

  async function status({ storageChannelId, credentialRef = null, accountId, sessionKey }) {
    const session = vault.get(`publish:upload:${sessionKey}`);
    if (!session || session.accountId !== accountId || session.storageChannelId !== storageChannelId) throw fail('UPLOAD_SESSION_MISSING');
    const token = await credential({ storageChannelId, credentialRef: credentialRef ?? session.credentialRef ?? null, accountId });
    let response;
    try {
      response = await fetchImpl(safeSession(session.location), { method: 'PUT', redirect: 'error',
        headers: { Authorization: `Bearer ${token}`, 'Content-Length': '0', 'Content-Range': `bytes */${session.byteCount}` },
        signal: AbortSignal.timeout(30000) });
    } catch { throw fail('UPLOAD_STATUS_UNCERTAIN', 502); }
    if (response.status === 308) {
      const range = response.headers.get('range');
      const match = /^bytes=0-(\d+)$/.exec(range ?? '');
      const offset = match ? Number(match[1]) + 1 : 0;
      if (!Number.isSafeInteger(offset) || offset < 0 || offset >= session.byteCount) throw fail('UPLOAD_STATUS_INVALID', 502);
      return { status: 'incomplete', offset };
    }
    if (!response.ok) throw classify(response);
    const body = await json(response);
    if (!/^[A-Za-z0-9_-]{11}$/.test(body.id ?? '')) throw fail('UPLOAD_STATUS_INVALID', 502);
    return { status: 'transferred', remoteId: body.id };
  }

  async function transfer({ storageChannelId, credentialRef = null, accountId, sessionKey, stream, offset = 0 }) {
    const session = vault.get(`publish:upload:${sessionKey}`);
    if (!session || session.accountId !== accountId || session.storageChannelId !== storageChannelId) throw fail('UPLOAD_SESSION_MISSING');
    if (!Number.isSafeInteger(offset) || offset < 0 || offset >= session.byteCount) throw fail('UPLOAD_OFFSET_INVALID', 400);
    const token = await credential({ storageChannelId, credentialRef: credentialRef ?? session.credentialRef ?? null, accountId });
    let response;
    try {
      response = await fetchImpl(safeSession(session.location), { method: 'PUT', redirect: 'error', duplex: 'half',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': session.mimeType,
          'Content-Length': String(session.byteCount - offset),
          'Content-Range': `bytes ${offset}-${session.byteCount - 1}/${session.byteCount}` },
        body: stream instanceof Readable ? stream : Readable.from(stream), signal: AbortSignal.timeout(30 * 60_000) });
    } catch { throw fail('UPLOAD_UNCERTAIN', 502); }
    if (response.status === 308) return { status: 'incomplete' };
    if (!response.ok) throw classify(response);
    const body = await json(response);
    if (!/^[A-Za-z0-9_-]{11}$/.test(body.id ?? '')) throw fail('UPLOAD_RESPONSE_UNCERTAIN', 502);
    return { status: 'transferred', remoteId: body.id };
  }

  async function schedule({ storageChannelId, credentialRef = null, accountId, remoteId, scheduledFor,
    audienceMadeForKids,containsSyntheticMedia }) {
    if (typeof audienceMadeForKids !== 'boolean' || typeof containsSyntheticMedia !== 'boolean')
      throw fail('PUBLISH_PAYLOAD_INVALID',400);
    const token = await credential({ storageChannelId, credentialRef, accountId });
    const query = new URLSearchParams({ part: 'snippet,status', id: remoteId });
    let read;
    try { read = await fetchImpl(`${API}/youtube/v3/videos?${query}`, { method: 'GET', redirect: 'error',
      headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30000) }); }
    catch { throw fail('REMOTE_STATUS_UNCERTAIN', 502); }
    if (!read.ok) throw classify(read);
    const current = (await json(read)).items?.find(v => v.id === remoteId && v.snippet?.channelId === accountId);
    if (!current) throw fail('REMOTE_DESTINATION_MISMATCH', 403);
    if (current.status?.privacyStatus !== 'private' || current.status?.publishAt)
      throw fail('REMOTE_STATE_REVIEW_REQUIRED');
    if (new Date(scheduledFor).getTime() <= now() + 15 * 60_000) throw fail('SCHEDULE_TOO_SOON');
    let response;
    const status={privacyStatus:'private',publishAt:new Date(scheduledFor).toISOString(),
      selfDeclaredMadeForKids:audienceMadeForKids,containsSyntheticMedia};
    for(const field of ['embeddable','publicStatsViewable'])if(typeof current.status?.[field]==='boolean')status[field]=current.status[field];
    if(['youtube','creativeCommon'].includes(current.status?.license))status.license=current.status.license;
    try { response = await fetchImpl(`${API}/youtube/v3/videos?part=status`, { method: 'PUT', redirect: 'error',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: remoteId,status }),
      signal: AbortSignal.timeout(30000) }); }
    catch { throw fail('SCHEDULE_UNCERTAIN', 502); }
    if (!response.ok) throw classify(response);
    const body = await json(response);
    if (body.id !== remoteId || body.status?.privacyStatus !== 'private' ||
        Date.parse(body.status?.publishAt ?? '') !== new Date(scheduledFor).getTime())
      throw fail('SCHEDULE_UNCERTAIN', 502);
    return { remoteId, remoteStatus: 'scheduled', scheduledFor: new Date(body.status.publishAt).toISOString(),
      permalinkUrl: `https://youtu.be/${remoteId}`,
      source: 'official_api', observedAt: new Date(now()).toISOString() };
  }

  async function publishNow({
    storageChannelId,
    credentialRef = null,
    accountId,
    remoteId,
    privacyStatus = 'public',
    audienceMadeForKids,
    containsSyntheticMedia
  }) {
    if (typeof audienceMadeForKids !== 'boolean' || typeof containsSyntheticMedia !== 'boolean') {
      throw fail('PUBLISH_PAYLOAD_INVALID', 400);
    }
    const targetPrivacy = ['public', 'unlisted', 'private'].includes(String(privacyStatus || 'public'))
      ? String(privacyStatus || 'public')
      : 'public';
    const token = await credential({ storageChannelId, credentialRef, accountId });
    const query = new URLSearchParams({ part: 'snippet,status', id: remoteId });
    let read;
    try {
      read = await fetchImpl(`${API}/youtube/v3/videos?${query}`, {
        method: 'GET',
        redirect: 'error',
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(30000)
      });
    } catch { throw fail('REMOTE_STATUS_UNCERTAIN', 502); }
    if (!read.ok) throw classify(read);
    const current = (await json(read)).items?.find((v) => v.id === remoteId && v.snippet?.channelId === accountId);
    if (!current) throw fail('REMOTE_DESTINATION_MISMATCH', 403);

    const status = {
      privacyStatus: targetPrivacy,
      selfDeclaredMadeForKids: audienceMadeForKids,
      containsSyntheticMedia
    };
    for (const field of ['embeddable', 'publicStatsViewable']) {
      if (typeof current.status?.[field] === 'boolean') status[field] = current.status[field];
    }
    if (['youtube', 'creativeCommon'].includes(current.status?.license)) status.license = current.status.license;

    let response;
    try {
      response = await fetchImpl(`${API}/youtube/v3/videos?part=status`, {
        method: 'PUT',
        redirect: 'error',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: remoteId, status }),
        signal: AbortSignal.timeout(30000)
      });
    } catch { throw fail('PUBLISH_UNCERTAIN', 502); }
    if (!response.ok) throw classify(response);
    const body = await json(response);
    const actualPrivacy = body.status?.privacyStatus || targetPrivacy;
    const lockedToPrivateByAudit = targetPrivacy === 'public' && actualPrivacy === 'private';
    return {
      remoteId,
      remoteStatus: actualPrivacy === 'public' || actualPrivacy === 'unlisted' ? 'published' : 'transferred',
      privacyStatus: actualPrivacy,
      lockedToPrivateByAudit,
      auditNotice: lockedToPrivateByAudit
        ? 'YouTube mantuvo el video en privado porque el proyecto OAuth está sujeto a verificación/auditoría de Google API.'
        : null,
      permalinkUrl: `https://youtu.be/${remoteId}`,
      scheduledFor: null,
      source: 'official_api',
      observedAt: new Date(now()).toISOString()
    };
  }

  async function observe({ storageChannelId, credentialRef = null, accountId, remoteId }) {
    const token = await credential({ storageChannelId, credentialRef, accountId });
    let response;
    try { response = await fetchImpl(`${API}/youtube/v3/videos?part=snippet%2Cstatus&id=${encodeURIComponent(remoteId)}`, {
      headers: { Authorization: `Bearer ${token}` }, redirect: 'error', signal: AbortSignal.timeout(30000) }); }
    catch { throw fail('REMOTE_STATUS_UNCERTAIN', 502); }
    if (!response.ok) throw classify(response);
    const item = (await json(response)).items?.find(v => v.id === remoteId && v.snippet?.channelId === accountId);
    if (!item) throw fail('REMOTE_STATUS_UNCERTAIN', 502);
    const remoteStatus = item.status?.privacyStatus === 'public' ? 'published' :
      item.status?.publishAt ? 'scheduled' : 'transferred';
    return { source: 'official_api', remoteId, remoteStatus,
      scheduledFor: item.status?.publishAt ?? null, observedAt: new Date(now()).toISOString() };
  }

  async function setThumbnail({ storageChannelId, credentialRef = null, accountId, remoteId, bytes, mimeType = 'image/jpeg', isShort = false }) {
    if (!['image/jpeg', 'image/png'].includes(mimeType)) throw fail('THUMBNAIL_TYPE_INVALID', 400);
    const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
    if (!buf.length || buf.length > 2 * 1024 * 1024) throw fail('THUMBNAIL_SIZE_INVALID', 400);
    const token = await credential({ storageChannelId, credentialRef, accountId });
    let response;
    try {
      response = await fetchImpl(`${API}/upload/youtube/v3/thumbnails/set?videoId=${encodeURIComponent(remoteId)}`, {
        method: 'POST',
        redirect: 'error',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': mimeType, 'Content-Length': String(buf.length) },
        body: buf,
        signal: AbortSignal.timeout(30000)
      });
    } catch { throw fail('THUMBNAIL_UPLOAD_UNCERTAIN', 502); }
    if (!response.ok) {
      if (isShort && (response.status === 400 || response.status === 403)) {
        return {
          source: 'official_api',
          remoteId,
          thumbnailSet: false,
          isShort: true,
          limitation: 'YOUTUBE_SHORTS_THUMBNAIL_API_UNSUPPORTED',
          observedAt: new Date(now()).toISOString()
        };
      }
      throw classify(response);
    }
    return { source: 'official_api', remoteId, thumbnailSet: true, isShort: Boolean(isShort), limitation: null, observedAt: new Date(now()).toISOString() };
  }

  async function updateMetadata({
    storageChannelId, credentialRef = null, accountId, remoteId,
    title = null, description = null, tags = null, defaultLanguage = null,
    defaultAudioLanguage = null, categoryId = null, hasPaidProductPlacement = null
  }) {
    const token = await credential({ storageChannelId, credentialRef, accountId });
    let read;
    try {
      read = await fetchImpl(`${API}/youtube/v3/videos?${new URLSearchParams({ part: 'snippet,status', id: remoteId })}`, {
        method: 'GET', redirect: 'error', headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30000)
      });
    } catch { throw fail('REMOTE_STATUS_UNCERTAIN', 502); }
    if (!read.ok) throw classify(read);
    const current = (await json(read)).items?.find(v => v.id === remoteId && v.snippet?.channelId === accountId);
    if (!current) throw fail('REMOTE_DESTINATION_MISMATCH', 403);
    const nextSnippet = {
      title: typeof title === 'string' && title.trim() ? title.trim().slice(0, 100) : current.snippet.title,
      description: typeof description === 'string' && description.trim() ? description : current.snippet.description,
      categoryId: (typeof categoryId === 'string' && /^\d{1,4}$/.test(categoryId)) ? categoryId : (current.snippet.categoryId || '22'),
      ...(Array.isArray(tags) ? { tags: sanitizeTags(tags) } : (current.snippet.tags ? { tags: current.snippet.tags } : {})),
      ...(typeof defaultLanguage === 'string' && /^[a-z]{2}(?:-[A-Z]{2})?$/.test(defaultLanguage) ? { defaultLanguage } : (current.snippet.defaultLanguage ? { defaultLanguage: current.snippet.defaultLanguage } : {})),
      ...(typeof defaultAudioLanguage === 'string' && /^[a-z]{2}(?:-[A-Z]{2})?$/.test(defaultAudioLanguage) ? { defaultAudioLanguage } : (current.snippet.defaultAudioLanguage ? { defaultAudioLanguage: current.snippet.defaultAudioLanguage } : {}))
    };
    const parts = ['snippet'];
    const bodyPayload = { id: remoteId, snippet: nextSnippet };
    if (typeof hasPaidProductPlacement === 'boolean') {
      bodyPayload.paidProductPlacementDetails = { hasPaidProductPlacement };
      parts.push('paidProductPlacementDetails');
    }
    let response;
    try {
      response = await fetchImpl(`${API}/youtube/v3/videos?part=${encodeURIComponent(parts.join(','))}`, {
        method: 'PUT',
        redirect: 'error',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(bodyPayload),
        signal: AbortSignal.timeout(30000)
      });
    } catch { throw fail('METADATA_UPDATE_UNCERTAIN', 502); }
    if (!response.ok) throw classify(response);
    return { source: 'official_api', remoteId, metadataUpdated: true, observedAt: new Date(now()).toISOString() };
  }

  async function listPlaylists({ storageChannelId, credentialRef = null, accountId }) {
    const token = await credential({ storageChannelId, credentialRef, accountId });
    let response;
    try {
      response = await fetchImpl(`${API}/youtube/v3/playlists?part=snippet%2CcontentDetails&mine=true&maxResults=50`, {
        method: 'GET',
        redirect: 'error',
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(20000)
      });
    } catch { throw fail('PROVIDER_UNAVAILABLE', 502); }
    if (!response.ok) throw classify(response);
    const data = await json(response);
    const items = Array.isArray(data?.items) ? data.items : [];
    return items
      .filter((p) => !accountId || !p.snippet?.channelId || p.snippet.channelId === accountId)
      .map((p) => ({
        id: String(p.id),
        title: String(p.snippet?.title ?? '').slice(0, 150),
        description: String(p.snippet?.description ?? '').slice(0, 400),
        itemCount: Number(p.contentDetails?.itemCount ?? 0)
      }));
  }

  async function addToPlaylist({ storageChannelId, credentialRef = null, accountId, videoId, playlistId }) {
    if (!/^[A-Za-z0-9_-]{11}$/.test(videoId ?? '') || typeof playlistId !== 'string' || !playlistId.trim()) {
      throw fail('PLAYLIST_PAYLOAD_INVALID', 400);
    }
    const token = await credential({ storageChannelId, credentialRef, accountId, captions: true });
    let response;
    try {
      response = await fetchImpl(`${API}/youtube/v3/playlistItems?part=snippet`, {
        method: 'POST',
        redirect: 'error',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          snippet: {
            playlistId: playlistId.trim(),
            resourceId: { kind: 'youtube#video', videoId }
          }
        }),
        signal: AbortSignal.timeout(20000)
      });
    } catch { throw fail('PLAYLIST_ASSIGN_UNCERTAIN', 502); }
    if (!response.ok) throw classify(response);
    const body = await json(response);
    return { source: 'official_api', playlistId: playlistId.trim(), playlistItemId: body?.id ?? null, videoId, added: true, observedAt: new Date(now()).toISOString() };
  }

  return { credential, begin, status, transfer, schedule, publishNow, observe, setThumbnail, updateMetadata, listPlaylists, addToPlaylist };
}
