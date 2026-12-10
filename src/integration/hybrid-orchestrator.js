// Unified Multichannel Hybrid Orchestrator (MR-HYBRID-ZERO-v1) — MR AUTOPOST CLOUD
// Single engine behind "APROBAR Y PROGRAMAR TODO":
// - YouTube  -> Official Google YouTube Data API (existing youtube-publisher)
// - Facebook -> Native Meta Graph API v27.0 (facebook-publisher)
// - Instagram & TikTok -> Zernio API v2 (zernio-publisher) with ZCR & explicit consent
// Features: persistent metadata-only ledger (Zero Storage), per-destination fault isolation,
// official quota deferral, duplicate prevention (HMAC-SHA256), and remote reconciliation.

import { createHmac, randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { uploadYoutubeCaptions } from './youtube-captions.js';
import { matchYoutubePlaylist } from './youtube-publisher.js';
import { decidePublicationRecovery } from '../core/publication-recovery.js';

const fail = (code, status = 409) => Object.assign(new Error(code), { code, status });
const LEDGER_VAULT_KEY = 'hybrid:ledger:v1';
const QUOTA_DEFER_MS = 60 * 60_000; // Defer 1 hour when an official platform reports 429/rate-limit

export function createHybridOrchestrator({
  vault,
  brandManager,
  youtubePublisher = null,
  facebookPublisher = null,
  zernioPublisher = null,
  fetchImpl = globalThis.fetch,
  idempotencySecret,
  now = Date.now
} = {}) {
  if (!vault?.get || !vault?.set || !brandManager?.getBrand || typeof idempotencySecret !== 'string' || idempotencySecret.length < 32) {
    throw fail('ORCHESTRATOR_CONFIGURATION_INVALID');
  }

  const activeKeys = new Set();

  function readLedger() {
    const raw = vault.get(LEDGER_VAULT_KEY);
    return raw && typeof raw === 'object' && Array.isArray(raw.items) ? raw : { items: [] };
  }

  function saveLedger(ledger) {
    // Metadata only — NEVER media bytes, scripts, or secrets!
    vault.set(LEDGER_VAULT_KEY, { items: ledger.items.slice(-500), updatedAt: new Date(now()).toISOString() });
  }

  function idempotencyKeyFor({ brandId = '', platform, accountId, contentDigest }) {
    return createHmac('sha256', idempotencySecret)
      .update(JSON.stringify(['mr-hybrid-v2', String(brandId ?? ''), platform, String(accountId), String(contentDigest).toLowerCase()]))
      .digest('hex');
  }

  function listJobs(brandId = null) {
    const { items } = readLedger();
    return (brandId ? items.filter(i => i.brandId === brandId) : items).map(i => ({ ...i }));
  }

  // Syncs Zernio detected IG/TikTok accounts into the user's active real brand without hardcoding brand names
  function syncZernioAccountsToBrand(brandId) {
    if (!zernioPublisher) return [];
    const status = zernioPublisher.getPublicStatus();
    if (!status.connected || !status.accounts.length) return [];
    const targetBrandId = brandId || brandManager.listBrands().activeBrandId;
    if (!targetBrandId || !brandManager.getBrand(targetBrandId)) throw fail('BRAND_NOT_FOUND', 404);
    const synced = [];
    for (const acc of status.accounts.filter(a => a.isActive !== false)) {
      brandManager.registerConnectionProfile({
        channelId: targetBrandId,
        platform: acc.platform,
        credentialRef: `zernio:${acc.platform}:${acc.id}`,
        profiles: [{
          platform: acc.platform,
          id: acc.id,
          name: acc.name,
          username: acc.username,
          avatarUrl: acc.avatarUrl,
          followers: acc.followers,
          posts: acc.posts,
          views: acc.views,
          updatedAt: acc.updatedAt
        }],
        verifiedAt: status.verifiedAt,
        explicitConnect: true
      });
      const binding = brandManager.resolveBrandAccount(targetBrandId, acc.platform, acc.id);
      if (binding.status === 'resolved' && binding.account.credentialRef === `zernio:${acc.platform}:${acc.id}`) {
        synced.push(acc);
      }
    }
    // The user explicitly selected Connect/Verify Zernio for this brand.
    // Select only a unique, verified, owned account per platform; retain all native credentials.
    for (const plat of ['instagram', 'tiktok']) {
      const eligible = synced.filter(a => a.platform === plat);
      if (eligible.length === 1 && status.accounts.filter(a => a.platform === plat && a.isActive !== false).length === 1) {
        brandManager.selectDestination({ brandId: targetBrandId, platform: plat, remoteId: eligible[0].id });
      }
    }
    return synced;
  }

  function assignZernioAccountToBrand({ brandId, platform, remoteId } = {}) {
    if (!zernioPublisher) throw fail('ZERNIO_NOT_CONFIGURED', 400);
    if (!brandId || !brandManager.getBrand(brandId)) throw fail('BRAND_NOT_FOUND', 404);
    if (!['instagram', 'tiktok'].includes(platform)) throw fail('INVALID_ZERNIO_PLATFORM', 400);
    const status = zernioPublisher.getPublicStatus();
    if (!status.connected) throw fail('ZERNIO_NOT_CONFIGURED', 400);
    const acc = (status.accounts ?? []).find(a => a.platform === platform && String(a.id) === String(remoteId) && a.isActive !== false);
    if (!acc) throw fail('ACCOUNT_NOT_FOUND', 404);
    brandManager.registerConnectionProfile({
      channelId: brandId,
      platform: acc.platform,
      credentialRef: `zernio:${acc.platform}:${acc.id}`,
      profiles: [{
        platform: acc.platform,
        id: acc.id,
        name: acc.name,
        username: acc.username,
        avatarUrl: acc.avatarUrl,
        followers: acc.followers,
        posts: acc.posts,
        views: acc.views,
        updatedAt: acc.updatedAt
      }],
      verifiedAt: status.verifiedAt,
      explicitConnect: true
    });
    brandManager.selectDestination({ brandId, platform: acc.platform, remoteId: acc.id });
    return { brand: brandManager.getBrand(brandId), assignedAccount: acc };
  }

  // Unified preflight across all 4 networks for the active brand (no fake green indicators!)
  async function preflightAll(brandId) {
    const brand = brandManager.getBrand(brandId);
    if (!brand) throw fail('BRAND_NOT_FOUND', 404);
    const zernioStatus = zernioPublisher ? zernioPublisher.getPublicStatus() : null;

    const results = {};

    // 1. YouTube (Google API)
    const ytRes = brandManager.resolveBrandAccount(brandId, 'youtube');
    if (ytRes.status === 'resolved' && youtubePublisher) {
      try {
        await youtubePublisher.credential({
          storageChannelId: ytRes.account.storageChannelId,
          credentialRef: ytRes.account.credentialRef,
          accountId: ytRes.account.remoteId,
          captions: false
        });
        results.youtube = { platform: 'youtube', adapter: 'google_official', accountId: ytRes.account.remoteId, accountName: ytRes.account.name, publishReady: true, readOnly: false, reason: 'OK' };
      } catch (e) {
        results.youtube = { platform: 'youtube', adapter: 'google_official', accountId: ytRes.account.remoteId, accountName: ytRes.account.name, publishReady: false, readOnly: true, reason: e.code ?? 'NOT_READY' };
      }
    } else {
      results.youtube = { platform: 'youtube', adapter: 'google_official', publishReady: false, readOnly: false, reason: ytRes.status === 'ambiguous' ? 'DESTINATION_SELECTION_REQUIRED' : 'NOT_CONFIGURED' };
    }

    // 2. Facebook (Native Meta Graph API v27.0)
    const fbRes = brandManager.resolveBrandAccount(brandId, 'facebook');
    if (fbRes.status === 'resolved' && facebookPublisher) {
      try {
        const pre = await facebookPublisher.preflight({
          storageChannelId: fbRes.account.storageChannelId,
          credentialRef: fbRes.account.credentialRef,
          accountId: fbRes.account.remoteId
        });
        results.facebook = { ...pre, adapter: 'meta_graph_native', readOnly: !pre.publishReady, reason: pre.publishReady ? 'OK' : (pre.permissionsMissing.length ? 'PUBLISH_SCOPE_MISSING' : 'META_APP_DEVELOPMENT_MODE') };
      } catch (e) {
        results.facebook = { platform: 'facebook', adapter: 'meta_graph_native', accountId: fbRes.account.remoteId, publishReady: false, readOnly: true, reason: e.code ?? 'NOT_READY' };
      }
    } else {
      results.facebook = { platform: 'facebook', adapter: 'meta_graph_native', publishReady: false, readOnly: false, reason: fbRes.status === 'ambiguous' ? 'DESTINATION_SELECTION_REQUIRED' : 'NOT_CONFIGURED' };
    }

    // 3 & 4. Instagram & TikTok (Zernio API v2)
    for (const plat of ['instagram', 'tiktok']) {
      const selected = brandManager.resolveBrandAccount(brandId, plat);
      const zAcc = selected.status === 'resolved' && String(selected.account.credentialRef ?? '').startsWith('zernio:')
        ? zernioStatus?.accounts?.find(a => a.platform === plat && a.isActive && String(a.id) === String(selected.account.remoteId)) : null;
      if (!zernioStatus?.connected || !zAcc) {
        results[plat] = { platform: plat, adapter: 'zernio_v2', publishReady: false, readOnly: false, reason: 'ZERNIO_NOT_CONFIGURED' };
      } else if (!zernioStatus.zeroContentRetention?.active || (zAcc.effectiveContentRetention && zAcc.effectiveContentRetention !== 'none')) {
        results[plat] = { platform: plat, adapter: 'zernio_v2', accountId: zAcc.id, accountName: zAcc.name, publishReady: false, readOnly: true, reason: 'ZERNIO_ZERO_RETENTION_REQUIRED' };
      } else if (!zernioStatus.tempStorageConsent) {
        results[plat] = { platform: plat, adapter: 'zernio_v2', accountId: zAcc.id, accountName: zAcc.name, publishReady: false, readOnly: true, reason: 'ZERNIO_TEMP_STORAGE_CONSENT_REQUIRED' };
      } else {
        results[plat] = { platform: plat, adapter: 'zernio_v2', accountId: zAcc.id, accountName: zAcc.name, username: zAcc.username, publishReady: true, readOnly: false, reason: 'OK' };
      }
    }

    return {
      brandId,
      brandName: brand.name,
      zernio: zernioStatus,
      networks: results,
      readyCount: Object.values(results).filter(r => r.publishReady).length,
      checkedAt: new Date(now()).toISOString()
    };
  }

  // Single-click "APROBAR Y PROGRAMAR TODO" across all compatible networks with fault isolation & quota deferral!
  async function executeApprovedBatch({ brandId, approved, items = [] } = {}) {
    if (approved !== true || !Array.isArray(items) || !items.length) {
      throw fail('APPROVAL_REQUIRED', 400);
    }
    const brand = brandManager.getBrand(brandId);
    if (!brand) throw fail('BRAND_NOT_FOUND', 404);

    const ledger = readLedger();
    const outcomes = [];

    for (const item of items) {
      const platform = String(item?.platform ?? '').toLowerCase();
      const format = String(item?.format ?? 'video').toLowerCase();
      const accountId = String(item?.accountId ?? '');
      const contentDigest = String(item?.contentDigest ?? '').toLowerCase();
      if (!['youtube', 'facebook', 'instagram', 'tiktok'].includes(platform) || !accountId || !/^[a-f0-9]{64}$/.test(contentDigest)) {
        outcomes.push({ platform, accountId, state: 'action_required', code: 'PUBLISH_PAYLOAD_INVALID' });
        continue;
      }

      const idemKey = idempotencyKeyFor({ brandId, platform, accountId, contentDigest });
      const existing = ledger.items.find(x => x.idempotencyKey === idemKey);
      if (existing && ['remote_scheduled', 'published_confirmed', 'creator_inbox_pending'].includes(existing.state)) {
        outcomes.push({ ...existing, duplicate: true });
        continue;
      }
      if (activeKeys.has(idemKey)) {
        outcomes.push({ platform, accountId, idempotencyKey: idemKey, state: 'action_required', code: 'TRANSFER_IN_PROGRESS' });
        continue;
      }

      activeKeys.add(idemKey);
      const jobId = existing?.id ?? randomUUID();
      const record = existing ?? {
        id: jobId,
        brandId,
        platform,
        format,
        accountId,
        idempotencyKey: idemKey,
        contentDigest,
        scheduledFor: item.scheduledFor ?? null,
        state: 'approved',
        remoteId: null,
        permalinkUrl: null,
        lastErrorCode: null,
        deferredUntil: null,
        createdAt: new Date(now()).toISOString(),
        updatedAt: new Date(now()).toISOString()
      };
      if (!existing) ledger.items.push(record);

      const itemStartMs = now();
      const requestedAtIso = new Date(itemStartMs).toISOString();
      try {
        let result;
        if (platform === 'facebook') {
          if (!facebookPublisher) throw fail('ADAPTER_NOT_CONFIGURED', 503);
          const resolved = brandManager.resolveBrandAccount(brandId, 'facebook', accountId);
          if (resolved.status !== 'resolved') throw fail('DESTINATION_NOT_AUTHORIZED', 403);
          const args = {
            storageChannelId: resolved.account.storageChannelId,
            credentialRef: resolved.account.credentialRef,
            accountId,
            title: item.title ?? '',
            description: item.description,
            scheduledFor: item.scheduledFor ?? null
          };
          if (format === 'carousel') {
            result = await facebookPublisher.publishCarousel({ ...args, images: item.images, expectedCarouselDigest: contentDigest });
          } else if (format === 'reel') {
            result = await facebookPublisher.publishReel({ ...args, stream: item.stream ?? Readable.from([item.bytes]), byteCount: item.byteCount, contentDigest });
          } else {
            result = await facebookPublisher.publishVideo({ ...args, stream: item.stream ?? Readable.from([item.bytes]), byteCount: item.byteCount, contentDigest });
          }
        } else if (platform === 'instagram' || platform === 'tiktok') {
          if (!zernioPublisher) throw fail('ADAPTER_NOT_CONFIGURED', 503);
          const selected = brandManager.resolveBrandAccount(brandId, platform);
          if (selected.status !== 'resolved' || String(selected.account.remoteId) !== accountId ||
            selected.account.credentialRef !== `zernio:${platform}:${accountId}`) throw fail('DESTINATION_NOT_AUTHORIZED', 403);
          result = await zernioPublisher.publishOrSchedule({
            platform,
            accountId,
            format,
            content: item.description || item.title,
            scheduledFor: item.scheduledFor ?? null,
            assets: item.assets ?? (item.stream
              ? [{ type: 'video', stream: item.stream, byteCount: item.byteCount, digest: contentDigest, filename: item.filename, mimeType: item.mimeType }]
              : (item.bytes ? [{ type: 'video', bytes: item.bytes, byteCount: item.byteCount ?? item.bytes.length, digest: contentDigest, filename: item.filename, mimeType: item.mimeType }] : [])),
            expectedCarouselDigest: format === 'carousel' ? contentDigest : null,
            coverAsset: item.coverAsset ?? null,
            tiktokSettings: item.tiktokSettings ?? null
          });
        } else if (platform === 'youtube') {
          if (format === 'carousel' || format === 'photos') {
            // YT-02: YouTube Community 10-image post — posts.insert is a restricted pilot without native scheduling.
            // Never exclude YouTube from the carousel: prepare text, 001-010 order, schedule, and official UI deep link.
            result = {
              source: 'assisted_handoff',
              platform: 'youtube',
              format: 'community_carousel',
              remoteId: null,
              remoteStatus: 'assisted_manual_pending',
              scheduledFor: item.scheduledFor ?? null,
              officialStudioUrl: `https://studio.youtube.com/channel/${encodeURIComponent(accountId)}/content/posts`,
              assistedSteps: [
                'Abrir Publicaciones de Comunidad en YouTube Studio con el enlace oficial.',
                'Cargar las 10 imágenes originales en orden 001 a 010 sin alterar.',
                'Pegar la descripción aprobada y programar en la fecha/hora asignada.',
                'Confirmar manualmente la programación en MR AUTOPOST CLOUD (evidencia manual).'
              ]
            };
          } else {
            if (!youtubePublisher) throw fail('ADAPTER_NOT_CONFIGURED', 503);
            const hasTracks = Boolean(item.tracks?.es && item.tracks?.en);
            const musicOnly = Boolean(item.musicOnly);
            // YT-01: BOTH Spanish and English SRT subtitles are MANDATORY on narrated YouTube Shorts & carousel-derived Short
            // (music-only pieces without narration are exempt; lab override allowed only when explicitly flagged).
            if (!hasTracks && !musicOnly && item.allowWithoutSrtForLab !== true) throw fail('YOUTUBE_SRT_ES_EN_REQUIRED', 400);
            if (typeof item.audienceMadeForKids !== 'boolean' || typeof item.containsSyntheticMedia !== 'boolean') {
              throw fail('YOUTUBE_DECLARATIONS_REQUIRED', 400);
            }
            const resolved = brandManager.resolveBrandAccount(brandId, 'youtube', accountId);
            if (resolved.status !== 'resolved') throw fail('DESTINATION_NOT_AUTHORIZED', 403);
            const credArgs = { storageChannelId: resolved.account.storageChannelId, credentialRef: resolved.account.credentialRef, accountId };
            const ytToken = await youtubePublisher.credential({ ...credArgs, captions: hasTracks || Boolean(item.playlistId || item.autoPlaylist) });

            // Check existing remote video first to avoid duplicate uploads on retries/uncertain state!
            let remoteId = record.remoteId || null;
            if (!remoteId && record.state === 'transfer_uncertain') {
              try {
                const st = await youtubePublisher.status({ ...credArgs, sessionKey: jobId });
                if (st?.status === 'transferred' && st.remoteId) remoteId = st.remoteId;
              } catch {}
            }
            if (!remoteId) {
              record.state = 'transfer_uncertain';
              record.updatedAt = new Date(now()).toISOString();
              saveLedger(ledger);
              await youtubePublisher.begin({
                ...credArgs,
                title: item.title,
                description: item.description,
                byteCount: item.byteCount,
                mimeType: item.mimeType ?? 'video/mp4',
                audienceMadeForKids: item.audienceMadeForKids,
                containsSyntheticMedia: item.containsSyntheticMedia,
                tags: item.tags ?? item.seoTags ?? null,
                defaultLanguage: item.defaultLanguage ?? null,
                defaultAudioLanguage: item.defaultAudioLanguage ?? null,
                categoryId: item.categoryId ?? null,
                hasPaidProductPlacement: typeof item.hasPaidProductPlacement === 'boolean' ? item.hasPaidProductPlacement : null,
                sessionKey: jobId
              });
              const xfer = await youtubePublisher.transfer({
                ...credArgs,
                sessionKey: jobId,
                stream: item.stream ?? Readable.from([item.bytes]),
                offset: 0
              });
              if (xfer.status !== 'transferred') throw fail('UPLOAD_INCOMPLETE', 409);
              remoteId = xfer.remoteId;
              record.remoteId = remoteId;
              record.state = 'transferred';
              record.updatedAt = new Date(now()).toISOString();
              saveLedger(ledger);
            } else if (youtubePublisher.updateMetadata) {
              await youtubePublisher.updateMetadata({
                ...credArgs,
                remoteId,
                title: item.title,
                description: item.description,
                tags: item.tags ?? item.seoTags ?? null,
                defaultLanguage: item.defaultLanguage ?? null,
                defaultAudioLanguage: item.defaultAudioLanguage ?? null,
                categoryId: item.categoryId ?? null,
                hasPaidProductPlacement: typeof item.hasPaidProductPlacement === 'boolean' ? item.hasPaidProductPlacement : null
              }).catch(() => {});
            }

            if (hasTracks) {
              const capRes = await uploadYoutubeCaptions({
                token: ytToken,
                videoId: remoteId,
                channelId: accountId,
                tracks: item.tracks,
                confirmed: true
              }, fetchImpl);
              const usable = r => r?.id && (r.status === 'verified_remote' || (r.status === 'existing' && r.trackStatus === 'serving'));
              if (!capRes.results.find(r => r.language === 'es' && usable(r)) || !capRes.results.find(r => r.language === 'en' && usable(r))) {
                throw fail('CAPTIONS_NOT_VERIFIED', 409);
              }
            }
            let thumbnailResult = null;
            if (item.coverAsset?.bytes && youtubePublisher.setThumbnail) {
              const isShortFormat = format === 'short' || format === 'reel';
              try {
                thumbnailResult = await youtubePublisher.setThumbnail({
                  ...credArgs,
                  remoteId,
                  bytes: item.coverAsset.bytes,
                  mimeType: item.coverAsset.mimeType ?? 'image/jpeg',
                  isShort: isShortFormat
                });
              } catch (thumbErr) {
                thumbnailResult = { thumbnailSet: false, errorCode: thumbErr?.code || 'THUMBNAIL_FAILED' };
              }
              record.thumbnailResult = thumbnailResult;
            }
            let playlistResult = null;
            const targetPlaylistId = item.playlistId || null;
            if (youtubePublisher.addToPlaylist && (targetPlaylistId || (item.autoPlaylist && youtubePublisher.listPlaylists))) {
              let chosenPlaylistId = targetPlaylistId;
              if (!chosenPlaylistId && item.autoPlaylist && youtubePublisher.listPlaylists) {
                try {
                  const playlists = await youtubePublisher.listPlaylists(credArgs);
                  const matched = matchYoutubePlaylist(playlists, {
                    title: item.title,
                    description: item.description,
                    tags: item.tags ?? item.seoTags ?? [],
                    code: item.code || '',
                    policy: item.playlistPolicy || 'review'
                  });
                  if (matched.playlistId) chosenPlaylistId = matched.playlistId;
                  else playlistResult = { added: false, needsReview: matched.needsReview, reason: matched.reason };
                } catch (plErr) {
                  playlistResult = { added: false, needsReview: true, errorCode: plErr?.code || 'PLAYLIST_LOOKUP_FAILED' };
                }
              }
              if (chosenPlaylistId) {
                try {
                  playlistResult = await youtubePublisher.addToPlaylist({ ...credArgs, videoId: remoteId, playlistId: chosenPlaylistId });
                } catch (plAddErr) {
                  playlistResult = { added: false, playlistId: chosenPlaylistId, needsReview: true, errorCode: plAddErr?.code || 'PLAYLIST_ASSIGN_FAILED' };
                }
              }
              record.playlistResult = playlistResult;
            }
            if (item.publishImmediately === true && !item.scheduledFor && youtubePublisher.publishNow) {
              result = await youtubePublisher.publishNow({
                ...credArgs,
                remoteId,
                privacyStatus: item.visibility || item.privacyStatus || 'public',
                audienceMadeForKids: item.audienceMadeForKids,
                containsSyntheticMedia: item.containsSyntheticMedia
              });
            } else {
              result = await youtubePublisher.schedule({
                ...credArgs,
                remoteId,
                scheduledFor: item.scheduledFor,
                audienceMadeForKids: item.audienceMadeForKids,
                containsSyntheticMedia: item.containsSyntheticMedia
              });
            }
            if (thumbnailResult) result.thumbnailResult = thumbnailResult;
            if (playlistResult) result.playlistResult = playlistResult;
          }
        }

        record.remoteId = result.remoteId ?? null;
        record.state = result.remoteStatus === 'published'
          ? 'published_confirmed'
          : result.remoteStatus === 'scheduled'
            ? 'remote_scheduled'
            : result.remoteStatus === 'creator_inbox_pending'
              ? 'creator_inbox_pending'
              : result.remoteStatus === 'assisted_manual_pending'
                ? 'assisted_manual_pending'
                : 'transferred';
        record.evidenceSource = result.source ?? 'official_api';
        record.officialStudioUrl = result.officialStudioUrl ?? null;
        record.assistedSteps = Array.isArray(result.assistedSteps) ? result.assistedSteps : [];
        if (result.permalinkUrl) record.permalinkUrl = result.permalinkUrl;
        if (result.privacyStatus) record.privacyStatus = result.privacyStatus;
        if (result.auditNotice) record.auditNotice = result.auditNotice;
        record.scheduledFor = result.scheduledFor ?? record.scheduledFor;
        record.lastErrorCode = null;
        record.failureReason = null;
        record.deferredUntil = null;
        record.requestedAt = requestedAtIso;
        record.respondedAt = new Date(now()).toISOString();
        record.durationMs = Math.max(0, now() - itemStartMs);
        record.transferState = record.remoteId ? 'transferred' : (record.state === 'assisted_manual_pending' ? 'assisted' : 'completed');
        record.publishState = record.state === 'published_confirmed' ? 'published' : (record.state === 'transferred' ? 'private_or_uploaded' : 'not_published');
        record.scheduleState = record.state === 'remote_scheduled' ? 'scheduled' : 'none';
        record.updatedAt = record.respondedAt;
        saveLedger(ledger);
        outcomes.push({ ...record, duplicate: false });
      } catch (err) {
        const code = err.code ?? 'PUBLISH_FAILED';
        record.requestedAt = requestedAtIso;
        record.respondedAt = new Date(now()).toISOString();
        record.durationMs = Math.max(0, now() - itemStartMs);
        record.failureReason = err.message || code;
        record.transferState = 'failed';
        record.publishState = 'failed';
        record.scheduleState = 'failed';
        if (code === 'API_RATE_LIMIT') {
          const deferMs = Number.isFinite(err.retryAfter) && err.retryAfter > 0 ? err.retryAfter * 1000 : QUOTA_DEFER_MS;
          const nextIso = new Date(now() + deferMs).toISOString();
          record.state = 'deferred_quota';
          record.deferredUntil = nextIso;
          record.scheduledFor = nextIso;
          record.lastErrorCode = code;
        } else {
          record.state = 'action_required';
          record.lastErrorCode = code;
        }
        record.updatedAt = new Date(now()).toISOString();
        saveLedger(ledger);
        // Fault isolation: continue with the remaining authorized networks!
        outcomes.push({ ...record, duplicate: false });
      } finally {
        activeKeys.delete(idemKey);
      }
    }

    return { brandId, outcomes, total: outcomes.length, completedAt: new Date(now()).toISOString() };
  }

  async function reconcileAll(brandId) {
    const ledger = readLedger();
    const updated = [];
    for (const item of ledger.items) {
      if (item.brandId !== brandId || !item.remoteId) continue;
      if (!['remote_scheduled', 'creator_inbox_pending', 'transferred'].includes(item.state)) continue;
      try {
        let obs = null;
        if (item.platform === 'facebook' && facebookPublisher) {
          const r = brandManager.resolveBrandAccount(brandId, 'facebook', item.accountId);
          if (r.status === 'resolved') {
            obs = await facebookPublisher.observe({ storageChannelId: r.account.storageChannelId, credentialRef: r.account.credentialRef, accountId: item.accountId, remoteId: item.remoteId });
          }
        } else if ((item.platform === 'instagram' || item.platform === 'tiktok') && zernioPublisher) {
          obs = await zernioPublisher.observe({ remoteId: item.remoteId });
        } else if (item.platform === 'youtube' && youtubePublisher) {
          const r = brandManager.resolveBrandAccount(brandId, 'youtube', item.accountId);
          if (r.status === 'resolved') {
            obs = await youtubePublisher.observe({ storageChannelId: r.account.storageChannelId, credentialRef: r.account.credentialRef, accountId: item.accountId, remoteId: item.remoteId });
          }
        }
        if (obs) {
          item.state = obs.remoteStatus === 'published'
            ? 'published_confirmed'
            : obs.remoteStatus === 'scheduled'
              ? 'remote_scheduled'
              : obs.remoteStatus === 'creator_inbox_pending'
                ? 'creator_inbox_pending'
                : item.state;
          if (obs.permalinkUrl) item.permalinkUrl = obs.permalinkUrl;
          try {
            item.recoveryDecision = decidePublicationRecovery({
              publication: {
                id: item.id,
                accountId: item.accountId,
                channelId: item.brandId,
                platform: item.platform,
                state: item.state,
                remoteId: item.remoteId,
                scheduledFor: item.scheduledFor || new Date(now() + 3600_000).toISOString()
              },
              observation: {
                source: 'official_api',
                accountId: item.accountId,
                platform: item.platform,
                publicationId: item.id,
                trackingId: item.remoteId,
                status: obs.remoteStatus === 'published' ? 'published' : obs.remoteStatus === 'scheduled' ? 'scheduled' : 'processing',
                publishedId: obs.remoteStatus === 'published' ? item.remoteId : null,
                visibility: obs.remoteStatus === 'published' ? 'public' : 'private',
                observedAt: obs.observedAt || new Date(now()).toISOString()
              },
              now: new Date(now()),
              approved: true,
              consent: true,
              adapterVerified: true
            });
          } catch {}
          item.updatedAt = new Date(now()).toISOString();
          updated.push({ ...item });
        }
      } catch {
        // Keep last verified state on transient observation error
      }
    }
    if (updated.length) saveLedger(ledger);
    return { brandId, reconciled: updated.length, items: listJobs(brandId) };
  }

  function confirmAssistedManual({ brandId, id, manualUrl = null } = {}) {
    const ledger = readLedger();
    const record = ledger.items.find(x => x.brandId === brandId && x.id === id);
    if (!record) throw fail('PUBLICATION_NOT_FOUND', 404);
    if (record.state !== 'assisted_manual_pending') throw fail('ASSISTED_STATE_CONFLICT', 409);
    record.state = 'manual_confirmed';
    record.evidenceSource = 'owner_manual_confirmation';
    if (typeof manualUrl === 'string' && /^https:\/\/[^\s"'<>]{8,2048}$/.test(manualUrl)) {
      record.permalinkUrl = manualUrl;
    }
    record.updatedAt = new Date(now()).toISOString();
    saveLedger(ledger);
    return { ...record };
  }

  return {
    preflightAll,
    syncZernioAccountsToBrand,
    assignZernioAccountToBrand,
    executeApprovedBatch,
    confirmAssistedManual,
    reconcileAll,
    listJobs
  };
}
