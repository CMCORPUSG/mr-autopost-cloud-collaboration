// Puente entre el Cronograma y el motor oficial/híbrido (4 redes: YouTube, Facebook, Instagram, TikTok).
// No publica por su cuenta: arma las filas aprobadas y despacha al backend oficial (YouTube streaming o
// motor híbrido MR-HYBRID-ZERO-v1). Solo `remote_scheduled` o `published_confirmed` (evidencia oficial)
// cuentan como programado; `assisted_manual_pending` y `manual_confirmed` se reportan explícitamente.
import { combineDigests } from './manifest.js';

export const CONFIRMED = new Set(['remote_scheduled', 'published_confirmed']);
export const ASSISTED_STATES = new Set(['assisted_manual_pending', 'manual_confirmed']);
const NETWORKS = ['facebook', 'instagram', 'youtube', 'tiktok'];
const NAMES = { facebook: 'Facebook', instagram: 'Instagram', youtube: 'YouTube', tiktok: 'TikTok' };

/** Destinos según lo que el servidor dice: motor disponible + cuenta oficial de la marca (o Zernio para IG/TT). */
export function officialDestinations({ availability, connections = [], zernio = null, realBrand = false } = {}) {
  return NETWORKS.map((network) => {
    const c = connections.find((x) => x.provider === network);
    const zAcc = (network === 'instagram' || network === 'tiktok') && zernio?.connected
      ? (zernio.accounts ?? []).find((a) => a.platform === network && a.isActive !== false && c?.authMode === 'zernio_api_key' && String(c.accountId) === String(a.id))
      : null;
    const engine = availability?.enabled === true && (availability.platforms ?? []).includes(network);
    const shared = network === 'instagram' || network === 'tiktok';
    const accountId = shared ? zAcc?.id ?? null : c?.accountId ?? null;
    const storageChannelId = shared ? (zAcc ? 'zernio' : null) : c?.storageChannelId ?? null;
    let reason = null;
    if (!engine) reason = `No hay motor oficial de publicación para ${NAMES[network]}.`;
    else if (!realBrand) reason = 'Se necesita una marca real activa.';
    else if (!accountId || !storageChannelId) reason = `La marca no tiene una cuenta oficial de ${NAMES[network]} identificada.`;
    else if ((network === 'instagram' || network === 'tiktok') && zernio) {
      if (zernio.zeroContentRetention?.active !== true) reason = 'Activa Zero Content Retention (ZCR) en Zernio antes de publicar.';
      else if (zernio.tempStorageConsent !== true) reason = 'Confirma el consentimiento de almacenamiento temporal en Zernio.';
    }
    return { network, officialAccountId: accountId, storageChannelId, authorized: !reason, reason };
  });
}

/** Descripción final: texto aprobado más hashtags. */
export const composeDescription = (copy) => [copy?.description?.trim(), (copy?.hashtags ?? []).join(' ')].filter(Boolean).join('\n\n');

/** Requisitos del motor de YouTube para una fila de video (YT-01: SRT ES y EN obligatorios salvo video musical sin narración). */
export function youtubeRequirement({ row, copy, options, files, now = Date.now() }) {
  if (row.format !== 'video') return 'El motor de YouTube solo publica videos.';
  if (!files?.media) return 'Falta el archivo original.';
  if (files.media.type !== 'video/mp4') return 'YouTube requiere un MP4.';
  const musicOnly = Boolean(row.musicOnly || options?.musicOnly);
  if (!musicOnly && (!files.es || !files.en)) return 'YouTube requiere subtítulos SRT en español e inglés.';
  if (files.es && files.es.size > 200 * 1024) return 'Los SRT no pueden superar 200 KB.';
  if (files.en && files.en.size > 200 * 1024) return 'Los SRT no pueden superar 200 KB.';
  if (copy?.title && (copy.title.length > 100 || /[<>]/.test(copy.title))) return 'El título supera 100 caracteres o contiene < >.';
  const description = composeDescription(copy);
  if (/[<>]/.test(description) || new TextEncoder().encode(description).length > 5000) return 'La descripción contiene < > o supera 5000 bytes.';
  if (options?.visibility !== 'public' || !['yes', 'no'].includes(options.audience) || !['yes', 'no'].includes(options.synthetic)) return 'Responde las opciones obligatorias de YouTube.';
  if (row.at === null || row.at <= now + 15 * 60000 || row.at > now + 180 * 86400000) return 'La hora debe estar entre 15 minutos y 180 días en el futuro.';
  return null;
}

/** Requisitos por plataforma para los 8 flujos oficiales (FB-01/02, IG-01/02, TT-01/02, YT-01/02). */
export function platformRequirement({ row, copy, options, files, zernio = null, now = Date.now() }) {
  if (row.network === 'youtube') {
    if (row.format === 'photos') {
      const slides = files?.slides ?? [];
      if (slides.length < 2 || slides.length > 10) return 'YT-02 Comunidad requiere entre 2 y 10 imágenes ordenadas.';
      if (row.at === null || row.at <= now + 15 * 60000) return 'La hora debe estar al menos 15 minutos en el futuro.';
      return null;
    }
    return youtubeRequirement({ row, copy, options, files, now });
  }
  if (row.at === null || row.at <= now + 15 * 60000) return 'La hora debe estar al menos 15 minutos en el futuro.';
  if (row.format === 'photos') {
    const slides = files?.slides ?? [];
    const maxSlides = row.network === 'tiktok' ? 35 : 10;
    if (slides.length < 2 || slides.length > maxSlides) return `${NAMES[row.network]} requiere entre 2 y ${maxSlides} imágenes ordenadas.`;
  } else {
    if (!files?.media) return 'Falta el archivo original de video.';
    if (files.media.type && files.media.type !== 'video/mp4') return `${NAMES[row.network]} requiere un video MP4.`;
  }
  if ((row.network === 'instagram' || row.network === 'tiktok') && zernio) {
    if (!zernio.connected) return 'Conecta Zernio antes de publicar en Instagram/TikTok.';
    if (zernio.zeroContentRetention?.active !== true) return 'Zero Content Retention (ZCR) debe estar activo en Zernio.';
    if (zernio.tempStorageConsent !== true) return 'Falta consentimiento de almacenamiento temporal para Zernio.';
  }
  return null;
}

/** Filas aprobadas a partir del subconjunto listo para las 4 plataformas (YT-01/02, FB-01/02, IG-01/02, TT-01/02). */
export function buildOfficialRows({ eligible, copyOf, destinations, identities, options, files, availability = null }) {
  const useStreamingYoutube = availability ? availability.officialYoutube === true : true;
  return eligible.map(({ row }) => {
    const copy = copyOf(row.id);
    const dest = destinations.find((d) => d.network === row.network);
    const f = files.get(row.key) ?? {};
    const idRec = identities.get(row.key);
    const mediaDigests = (idRec?.files ?? []).filter((x) => x.role === 'media').map((x) => x.digest);
    const digest = row.format === 'photos'
      ? (mediaDigests.length === 10 ? combineDigests(mediaDigests) : (idRec?.pieceId ?? null))
      : (mediaDigests[0] ?? idRec?.pieceId);
    if (!digest) throw Error('INVALID_DIGEST');
    const title = copy.title.trim();
    const description = composeDescription(copy);
    const scheduledFor = new Date(row.at).toISOString();

    if (row.network === 'youtube' && row.format === 'video') {
      const media = f.media;
      return {
        id: row.id,
        key: row.key,
        dispatch: useStreamingYoutube ? 'official_youtube' : 'hybrid',
        row: {
          network: 'youtube',
          platform: 'youtube',
          format: 'video',
          accountId: dest.officialAccountId,
          storageChannelId: dest.storageChannelId,
          contentDigest: digest,
          mediaBytes: media.size,
          mimeType: 'video/mp4',
          publishVisibility: 'public',
          audienceMadeForKids: options.audience === 'yes',
          containsSyntheticMedia: options.synthetic === 'yes',
          hasPaidProductPlacement: Boolean(options.paidPromo === 'yes' || options.hasPaidProductPlacement),
          musicOnly: Boolean(row.musicOnly),
          tags: Array.isArray(copy?.seoTags) ? copy.seoTags : [],
          defaultLanguage: copy?.language || options.defaultLanguage || null,
          categoryId: copy?.categoryId || options.categoryId || null,
          playlistId: row.playlistId || options.playlistId || null,
          title,
          description,
          scheduledFor
        }
      };
    }

    if (row.network === 'youtube' && row.format === 'photos') {
      return {
        id: row.id,
        key: row.key,
        dispatch: 'hybrid',
        row: {
          network: 'youtube',
          platform: 'youtube',
          format: 'carousel',
          accountId: dest.officialAccountId,
          storageChannelId: dest.storageChannelId,
          contentDigest: digest,
          title,
          description,
          scheduledFor,
          slideCount: f.slides?.length ?? 0
        }
      };
    }

    return {
      id: row.id,
      key: row.key,
      dispatch: 'hybrid',
      row: {
        network: row.network,
        platform: row.network,
        format: row.format === 'photos' ? 'carousel' : 'reel',
        accountId: dest.officialAccountId,
        storageChannelId: dest.storageChannelId,
        contentDigest: digest,
        mediaBytes: f.media?.size ?? 0,
        mimeType: f.media?.type || 'video/mp4',
        title,
        description,
        scheduledFor,
        ...(row.network === 'tiktok' && options?.tiktokSettings ? { tiktokSettings: options.tiktokSettings } : {})
      }
    };
  });
}

const base64 = (bytes) => { let out = ''; for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(out); };
const srt = async (file) => base64(new TextEncoder().encode(await file.text()));
const fileBase64 = async (file) => base64(new Uint8Array(await file.arrayBuffer()));

/**
 * Recorre cada publicación aprobada across 4 redes. Un fallo en una no repite ni arrastra a las demás;
 * nada se marca programado sin evidencia del motor.
 */
export async function runOfficialPublication(api, { brandId, targets, files, signal, onStep } = {}) {
  const results = new Map();
  let batchId = null;
  let stepIndex = 0;
  const totalSteps = targets.length;

  const ytTargets = targets.filter((t) => (t.dispatch ?? 'official_youtube') === 'official_youtube');
  const hybridTargets = targets.filter((t) => t.dispatch === 'hybrid');

  if (ytTargets.length > 0) {
    const approved = await api.approve({ brandId, approved: true, rows: ytTargets.map((t) => t.row) });
    batchId = approved.batchId;
    for (let i = 0; i < ytTargets.length; i++) {
      const target = ytTargets[i], publication = approved.publications[i], f = files.get(target.key), id = publication.id;
      let state = publication.state;
      stepIndex++;
      try {
        if (signal?.aborted) throw Object.assign(Error('cancelado'), { code: 'TRANSFER_CANCELLED' });
        onStep?.(stepIndex, totalSteps, state, target);
        if (state === 'transfer_uncertain') {
          const seen = await api.reconcileTransfer({ brandId, id });
          state = seen.state;
          if (seen.resumeOffset !== undefined) state = (await api.transfer({ brandId, id, file: f.media, offset: seen.resumeOffset, signal })).state;
        } else if (state === 'approved') state = (await api.transfer({ brandId, id, file: f.media, signal })).state;
        if (state === 'transferred') {
          if (target.row.musicOnly && (!f.es || !f.en)) {
            state = 'captions_verified';
          } else {
            state = (await api.captions({ brandId, id, confirmed: true, tracks: { es: await srt(f.es), en: await srt(f.en) } })).state;
          }
        }
        if (state === 'captions_verified') state = (await api.schedule({ brandId, id })).state;
        else if (state === 'schedule_uncertain') state = (await api.reconcileRemote({ brandId, id })).state;
        results.set(target.id, { publicationId: id, state, code: null, evidenceSource: 'official_api' });
      } catch (error) {
        results.set(target.id, { publicationId: id, state: 'action_required', code: error.code ?? 'ERROR' });
        if (error.code === 'TRANSFER_CANCELLED') break;
      }
    }
  }

  for (const target of hybridTargets) {
    stepIndex++;
    const f = files.get(target.key) ?? {};
    try {
      if (signal?.aborted) throw Object.assign(Error('cancelado'), { code: 'TRANSFER_CANCELLED' });
      onStep?.(stepIndex, totalSteps, 'executing', target);
      const item = {
        id: target.id,
        key: target.key,
        ...target.row
      };
      const canStream = typeof api.initHybridStream === 'function' &&
        typeof api.uploadHybridStreamAsset === 'function' &&
        typeof api.executeHybridStreamSession === 'function';
      if (item.platform === 'tiktok' && !item.tiktokSettings) {
        throw Object.assign(Error('TikTok requiere configuración explícita de privacidad y consentimiento antes de enviar.'), { code: 'TIKTOK_SETTINGS_CONFIRMATION_REQUIRED' });
      }
      let res;
      if (canStream && !(item.format === 'carousel' && item.platform === 'youtube')) {
        if (item.platform === 'youtube' && item.format !== 'carousel') {
          item.tracks = {
            es: f.es ? await srt(f.es) : null,
            en: f.en ? await srt(f.en) : null
          };
        }
        const needsSession = item.format === 'carousel' || Boolean(f.cover) || typeof api.executeHybridStream !== 'function';
        if (!needsSession && f.media) {
          res = await api.executeHybridStream({ brandId, approved: true, item, file: f.media, signal });
        } else {
          const { streamSessionId } = await api.initHybridStream({ brandId, approved: true, item });
          if (item.format === 'carousel') {
            const slides = f.slides ?? [];
            for (let idx = 0; idx < slides.length; idx++) {
              if (signal?.aborted) throw Object.assign(Error('cancelado'), { code: 'TRANSFER_CANCELLED' });
              await api.uploadHybridStreamAsset({ streamSessionId, role: 'slide', file: slides[idx], order: idx + 1, signal });
            }
            res = await api.executeHybridStreamSession({ streamSessionId, file: null, signal });
          } else {
            if (f.cover) {
              await api.uploadHybridStreamAsset({ streamSessionId, role: 'cover', file: f.cover, order: 1, signal });
            }
            res = await api.executeHybridStreamSession({ streamSessionId, file: f.media ?? null, signal });
          }
        }
      } else {
        if (item.format === 'carousel') {
          if (item.platform !== 'youtube') {
            item.images = [];
            const slides = f.slides ?? [];
            for (let idx = 0; idx < slides.length; idx++) {
              const slideFile = slides[idx];
              item.images.push({
                order: idx + 1,
                filename: slideFile.name || `slide_${String(idx + 1).padStart(3, '0')}.jpg`,
                mimeType: slideFile.type || 'image/jpeg',
                dataBase64: await fileBase64(slideFile)
              });
            }
          } else {
            item.images = (f.slides ?? []).map((slideFile, idx) => ({
              order: idx + 1,
              filename: slideFile.name || `slide_${String(idx + 1).padStart(3, '0')}.jpg`
            }));
          }
        } else {
          if (f.media) item.mediaBase64 = await fileBase64(f.media);
          if (f.cover) item.coverBase64 = await fileBase64(f.cover);
          if (item.platform === 'youtube') {
            item.tracks = {
              es: f.es ? await srt(f.es) : null,
              en: f.en ? await srt(f.en) : null
            };
          }
        }
        res = await api.executeHybridItem({ brandId, approved: true, item });
      }
      batchId ??= res.batchId;
      const out = res.item ?? {};
      results.set(target.id, {
        publicationId: out.id ?? target.id,
        state: out.state ?? 'action_required',
        code: out.lastErrorCode ?? out.code ?? null,
        remoteId: out.remoteId ?? null,
        evidenceSource: out.evidenceSource ?? null,
        assistedSteps: out.assistedSteps ?? [],
        officialStudioUrl: out.officialStudioUrl ?? null
      });
    } catch (error) {
      results.set(target.id, { publicationId: target.id, state: 'action_required', code: error.code ?? 'ERROR' });
      if (error.code === 'TRANSFER_CANCELLED') break;
    }
  }

  return { batchId, results };
}
