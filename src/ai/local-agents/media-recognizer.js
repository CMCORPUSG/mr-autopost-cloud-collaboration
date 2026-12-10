// Automatic In-Memory Multimodal Media Recognizer — MR AUTOPOST CLOUD
// Recognizes unscripted videos (audio/frames/probe), silent videos (visual sequence only),
// scripted videos (script/SRT + visual metadata), and ordered image carousels WITHOUT
// storing heavy media or inventing unverified events.

import { createHash } from 'node:crypto';
import { extractJsonObject } from './consensus-engine.js';

const RECOGNITION_PREFERRED_AI = Object.freeze(['gemini', 'gpt', 'claude']);

function cleanText(v) {
  return String(v ?? '').replace(/\r\n/g, '\n').trim();
}

function stripSrt(v) {
  return cleanText(v)
    .replace(/^\d+\s*$/gm, '')
    .replace(/\d{2}:\d{2}:\d{2}[,.]\d{3}\s*-->\s*\d{2}:\d{2}:\d{2}[,.]\d{3}.*$/gm, '')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

function detectTextLanguages({ scriptText = '', esText = '', enText = '', viText = '', fallback = [] } = {}) {
  const langs = new Set(Array.isArray(fallback) ? fallback : []);
  if (esText) langs.add('es');
  if (enText) langs.add('en');
  if (viText) langs.add('vi');
  const sample = cleanText(scriptText);
  if (sample) {
    if (/[ăâđêôơưĂÂĐÊÔƠƯáàảãạấầẩẫậắằẳẵặéèẻẽẹếềểễệíìỉĩịóòỏõọốồổỗộớờởỡợúùủũụứừửữựýỳỷỹỵ]|\b(?:của|không|những|trong|được|người|này|với|một)\b/i.test(sample)) {
      langs.add('vi');
    } else if (/[ñáéíóúü¿¡]|\b(?:para|como|pero|sobre|entre|cuando|donde|porque|contenido|canal)\b/i.test(sample)) {
      langs.add('es');
    } else if (/\b(?:the|and|for|with|this|that|your|from|about|how|video)\b/i.test(sample)) {
      langs.add('en');
    } else if (!langs.size) {
      langs.add('es');
    }
  }
  return [...langs];
}

export function computePlatformCompatibility(format = 'reel', { networks = ['facebook', 'instagram', 'youtube', 'tiktok'], slideCount = 0 } = {}) {
  const isCarousel = format === 'photos' || format === 'carousel';
  const out = {};
  for (const net of networks) {
    if (net === 'youtube' && isCarousel) {
      out.youtube = {
        compatible: false,
        mode: 'assisted_manual_community',
        reason: 'YOUTUBE_CAROUSEL_UNSUPPORTED',
        message: 'YouTube no admite publicación automática estándar de carruseles por API oficial; usa video MP4 o publicación manual asistida en YouTube Studio.'
      };
    } else if (net === 'instagram' && isCarousel) {
      const ok = slideCount >= 2 && slideCount <= 10;
      out.instagram = {
        compatible: ok,
        mode: 'official_api',
        limit: '2..10',
        reason: ok ? null : 'INSTAGRAM_CAROUSEL_LIMIT',
        message: ok ? 'Carrusel compatible con Instagram (2 a 10 imágenes).' : `Instagram requiere entre 2 y 10 imágenes (detectadas: ${slideCount}).`
      };
    } else if ((net === 'facebook' || net === 'tiktok') && isCarousel) {
      const ok = slideCount >= 2 && slideCount <= 35;
      out[net] = {
        compatible: ok,
        mode: 'official_api',
        limit: '2..35',
        reason: ok ? null : `${net.toUpperCase()}_CAROUSEL_LIMIT`,
        message: ok ? `Carrusel compatible con ${net} (2 a 35 imágenes).` : `${net} requiere entre 2 y 35 imágenes (detectadas: ${slideCount}).`
      };
    } else {
      out[net] = { compatible: true, mode: 'official_api', reason: null, message: 'Compatible.' };
    }
  }
  return out;
}

function makeRecognitionCacheKey(channelId, piece, media) {
  const hashInput = {
    channelId: String(channelId || 'default'),
    format: piece.format || 'reel',
    digest: media.contentDigest || null,
    label: piece.label || '',
    transcriptHash: media.transcript ? createHash('sha256').update(media.transcript).digest('hex') : null,
    probe: media.probe ? { dur: media.probe.durationSec, w: media.probe.width, h: media.probe.height } : null,
    slides: (media.slides || media.images || []).length,
    frames: (media.frames || []).length,
    slideNames: (media.slideNames || []).slice(0, 12),
    hasAudio: Boolean(media.audio?.data)
  };
  return createHash('sha256').update(JSON.stringify(hashInput)).digest('hex');
}

function buildFactualFallbackSummary({ label, format, isCarousel, probe, slides, frames, hasAudio, transcript, slideNames }) {
  const parts = [];
  const cleanLabel = cleanText(label).replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[_-]+/g, ' ').trim();
  if (isCarousel) {
    const count = slides.length || slideNames.length;
    if (count === 0) return null;
    parts.push(`Carrusel visual ordenado de ${count} imagen(es)${cleanLabel ? ` titulado "${cleanLabel}"` : ''}.`);
    if (slideNames.length) {
      parts.push(`Secuencia original de láminas: ${slideNames.slice(0, 10).join(' -> ')}.`);
    }
    return parts.join(' ');
  }

  const hasValidProbe = Boolean(probe && (probe.ok || Number.isFinite(probe.durationSec) || Number.isFinite(probe.width)));
  if (!transcript && frames.length === 0 && !hasValidProbe && !hasAudio) {
    return null;
  }

  parts.push(`Pieza audiovisual (${format || 'reel'})${cleanLabel ? `: "${cleanLabel}"` : ''}.`);
  if (hasValidProbe) {
    const dims = probe.width && probe.height ? `${probe.width}x${probe.height}` : 'resolución detectada';
    const dur = Number.isFinite(probe.durationSec) ? `${Math.round(probe.durationSec)} s` : 'duración variable';
    parts.push(`Especificación técnica verificada: ${dims}, ${dur}.`);
  }
  if (transcript) {
    parts.push(`Transcripción detectada: ${transcript.slice(0, 1200)}`);
  } else if (hasAudio) {
    parts.push('Pista de audio presente; contexto visual complementado con fotogramas representativos.');
  } else {
    parts.push('Sin pista de audio hablada; contexto basado únicamente en secuencia visual y fotogramas.');
  }
  if (frames.length > 0) {
    parts.push(`Fotogramas representativos extraídos: ${frames.length}.`);
  }
  return parts.join(' ');
}

export async function recognizePieceMedia({
  piece = {},
  channelId = 'default',
  agentManager = null,
  cache = null,
  now = Date.now,
  signal = null,
  timeoutMs = 60_000
} = {}) {
  const startedAt = now();
  const label = cleanText(piece.label || piece.id || 'Pieza editorial').slice(0, 140);
  const format = cleanText(piece.format || 'reel') || 'reel';
  const isCarousel = format === 'photos' || format === 'carousel';
  const networks = Array.isArray(piece.networks) && piece.networks.length
    ? piece.networks
    : ['facebook', 'instagram', 'youtube', 'tiktok'];

  const scriptText = cleanText(piece.script ?? piece.source ?? '');
  const esText = stripSrt(piece.subtitlesEs ?? '');
  const enText = stripSrt(piece.subtitlesEn ?? '');
  const viText = stripSrt(piece.subtitlesVi ?? '');
  const originalLang = ['es', 'en', 'vi'].includes(piece.originalLanguage) ? piece.originalLanguage : null;
  const srtByLang = { es: esText, en: enText, vi: viText };
  const origSrt = originalLang ? srtByLang[originalLang] : (esText || enText || viText);
  const translatedSrtParts = ['es', 'en', 'vi'].filter((l) => srtByLang[l] && srtByLang[l] !== origSrt).map((l) => srtByLang[l]);
  // Strict waterfall priority: script (if valid/sufficient) > original SRT > translated SRT
  const waterfallSource = scriptText.length >= 12
    ? { mode: 'script', text: scriptText }
    : origSrt
      ? { mode: 'srt_original', text: origSrt }
      : translatedSrtParts.length
        ? { mode: 'srt_translated', text: translatedSrtParts[0] }
        : scriptText
          ? { mode: 'script', text: scriptText }
          : null;
  const manualBrief = waterfallSource
    ? [waterfallSource.text, scriptText && waterfallSource.text !== scriptText ? scriptText : '', ...translatedSrtParts.filter((t) => t !== waterfallSource.text)].filter(Boolean).join('\n\n').trim()
    : '';

  const media = piece.mediaInspection && typeof piece.mediaInspection === 'object' ? piece.mediaInspection : {};
  const topFrames = Array.isArray(piece.frames) ? piece.frames : (Array.isArray(piece.images) ? piece.images : []);
  const mediaFrames = Array.isArray(media.frames) ? media.frames : (Array.isArray(media.images) ? media.images : topFrames);
  const frames = mediaFrames.filter((x) => x?.data);
  const rawSlides = Array.isArray(media.slides) ? media.slides : (Array.isArray(media.images) ? media.images : (Array.isArray(piece.slides) ? piece.slides : topFrames));
  const slides = rawSlides.filter((x) => x && (x.data || x.name));
  const slideNames = Array.isArray(media.slideNames)
    ? media.slideNames.map((n) => cleanText(n)).filter(Boolean)
    : slides.map((s, idx) => cleanText(s.name || `Lámina ${idx + 1}`)).filter(Boolean);
  const audioRaw = media.audio ?? piece.audio ?? null;
  const audio = typeof audioRaw === 'string' && audioRaw.length > 0
    ? { data: audioRaw, mime: 'audio/wav' }
    : (audioRaw?.data ? audioRaw : null);
  const transcript = cleanText(media.transcript || piece.transcript || '');
  const probe = media.probe && typeof media.probe === 'object' ? media.probe : (piece.probe && typeof piece.probe === 'object' ? piece.probe : null);
  const hasAudio = Boolean(audio || transcript || media.hasAudio === true || probe?.hasAudio === true);
  const slideCount = isCarousel ? Math.max(slides.length, slideNames.length, Number(media.slideCount || piece.slideCount || 0)) : 0;

  const platformCompatibility = computePlatformCompatibility(format, { networks, slideCount });
  const compatibleNetworks = networks.filter((n) => platformCompatibility[n]?.compatible !== false);
  const detectedLanguages = detectTextLanguages({ scriptText, esText, enText, viText });

  // Fast path: valid script or SRT suffices -> skip expensive audiovisual AI recognition
  if (manualBrief) {
    return {
      ok: true,
      reusedFromCache: false,
      recognitionMode: 'script_srt',
      waterfallStage: waterfallSource?.mode || 'script_srt',
      skippedAudiovisual: true,
      providerUsed: null,
      factualContext: manualBrief.slice(0, 3200),
      visualElements: [],
      detectedText: [],
      detectedLanguages,
      hasAudio,
      frameCount: frames.length,
      slideCount,
      slideNames,
      platformCompatibility,
      compatibleNetworks,
      durationMs: Math.max(0, now() - startedAt)
    };
  }

  const cacheKey = makeRecognitionCacheKey(channelId, { label, format }, { ...media, frames, slides, slideNames, transcript, audio, probe });
  if (cache?.has?.(cacheKey)) {
    const hit = cache.get(cacheKey);
    if (hit) {
      return {
        ...hit,
        reusedFromCache: true,
        platformCompatibility,
        compatibleNetworks,
        durationMs: Math.max(0, now() - startedAt)
      };
    }
  }

  const imagesForAi = (isCarousel ? slides : frames)
    .filter((img) => typeof img?.data === 'string' && img.data.length > 0)
    .slice(0, isCarousel ? 6 : 3)
    .map((img) => ({ mime: img.mime || 'image/jpeg', data: img.data }));

  // Check if a real local multimodal AI is available to inspect frames/slides/audio
  let aiRecognition = null;
  let aiProviderUsed = null;
  if (agentManager?.getStatus && agentManager?.executeProvider && (imagesForAi.length > 0 || audio || transcript)) {
    const snap = agentManager.getStatus();
    const candidates = RECOGNITION_PREFERRED_AI.filter((p) => snap?.agents?.[p]?.status === 'ON');
    const recPrompt = JSON.stringify({
      task: isCarousel ? 'carousel_visual_recognition' : (hasAudio ? 'video_audio_visual_recognition' : 'silent_video_visual_recognition'),
      label,
      format,
      slideCount: isCarousel ? slideCount : undefined,
      slideOrder: isCarousel ? slideNames.slice(0, 10) : undefined,
      audioPresent: hasAudio,
      transcript: transcript ? transcript.slice(0, 1800) : null,
      probe: probe ? { durationSec: probe.durationSec, width: probe.width, height: probe.height } : null,
      rules: [
        'Describe ÚNICAMENTE hechos observables en imágenes, texto en pantalla o audio/transcripción.',
        isCarousel ? 'Respeta el orden original 1..N de las láminas y extrae el hilo narrativo.' : null,
        !hasAudio ? 'NO hay audio hablado: NO inventes diálogos ni hechos no visibles.' : null,
        'Devuelve JSON: {"summary":"...","visualElements":["..."],"detectedText":["..."],"detectedLanguages":["es"]}'
      ].filter(Boolean)
    });

    for (const provider of candidates) {
      if (signal?.aborted) break;
      try {
        const res = await agentManager.executeProvider(provider, {
          confirmed: true,
          prompt: recPrompt,
          systemInstructions: 'Eres un analizador multimodal factual. Responde solo JSON válido sin inventar datos.',
          timeoutMs: Math.min(timeoutMs, 45_000),
          signal,
          pieceLabel: `Recognition:${label}`,
          networks: compatibleNetworks,
          images: imagesForAi,
          audio
        });
        const parsed = extractJsonObject(res?.text);
        if (parsed && typeof parsed.summary === 'string' && parsed.summary.trim().length >= 12) {
          aiRecognition = {
            summary: parsed.summary.trim().slice(0, 1600),
            visualElements: Array.isArray(parsed.visualElements) ? parsed.visualElements.map((x) => cleanText(x)).filter(Boolean).slice(0, 8) : [],
            detectedText: Array.isArray(parsed.detectedText) ? parsed.detectedText.map((x) => cleanText(x)).filter(Boolean).slice(0, 8) : [],
            detectedLanguages: Array.isArray(parsed.detectedLanguages) && parsed.detectedLanguages.length
              ? parsed.detectedLanguages.map((x) => cleanText(x).slice(0, 8)).filter(Boolean)
              : ['es']
          };
          aiProviderUsed = provider;
          break;
        }
      } catch {
        // Fall through cleanly to next AI or factual metadata summary
      }
    }
  }

  const factualFallback = buildFactualFallbackSummary({
    label,
    format,
    isCarousel,
    probe,
    slides,
    frames,
    hasAudio,
    transcript,
    slideNames
  });

  if (!aiRecognition && !factualFallback) {
    return {
      ok: false,
      code: 'MEDIA_RECOGNITION_UNRELIABLE',
      needsManualContext: true,
      recognitionMode: isCarousel ? 'carousel' : (hasAudio ? 'video_without_script' : 'video_without_audio'),
      platformCompatibility,
      compatibleNetworks,
      message: `No se pudo interpretar automáticamente "${label}" (sin guion, SRT, audio ni fotogramas válidos). Agrega una nota breve opcional.`,
      durationMs: Math.max(0, now() - startedAt)
    };
  }

  const factualContext = aiRecognition
    ? [
        aiRecognition.summary,
        aiRecognition.detectedText.length ? `Texto visible: ${aiRecognition.detectedText.join(' | ')}` : '',
        aiRecognition.visualElements.length ? `Elementos visuales: ${aiRecognition.visualElements.join(', ')}` : '',
        transcript ? `Transcripción: ${transcript.slice(0, 900)}` : '',
        factualFallback || ''
      ].filter(Boolean).join('\n').slice(0, 3200)
    : factualFallback.slice(0, 3200);

  const waterfallStage = isCarousel
    ? 'carousel'
    : (hasAudio && frames.length > 0 && aiRecognition)
      ? 'av_combined'
      : hasAudio
        ? 'audio'
        : frames.length > 0
          ? 'frames'
          : 'metadata';

  const result = {
    ok: true,
    reusedFromCache: false,
    recognitionMode: isCarousel ? 'carousel' : (hasAudio ? 'video_without_script' : 'video_without_audio'),
    waterfallStage,
    recognitionMethod: aiRecognition ? 'multimodal_ai_verified' : 'visual_metadata_factual',
    providerUsed: aiProviderUsed,
    factualContext,
    visualElements: aiRecognition?.visualElements ?? [],
    detectedText: aiRecognition?.detectedText ?? [],
    detectedLanguages: aiRecognition?.detectedLanguages ?? detectedLanguages,
    hasAudio,
    frameCount: frames.length,
    slideCount,
    slideNames,
    platformCompatibility,
    compatibleNetworks,
    durationMs: Math.max(0, now() - startedAt)
  };

  if (cache?.set) {
    cache.set(cacheKey, result);
  }
  return result;
}
