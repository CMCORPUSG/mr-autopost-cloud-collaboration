import { createHash, randomUUID } from 'node:crypto';
import { Platforms } from '../core/capabilities.js';
import { carouselDigest } from '../core/carousel.js';
import { requireThat } from '../core/errors.js';

/**
 * MR AUTOPOST CLOUD — Script-First Editorial Intelligence (Phase 07)
 *
 * - Script (guion) is mandatory first; supports revisions and SHA-256 digesting (no raw media storage).
 * - Accepts variable number of videos (0, 1, 5, 6, 7, 8...) with per-piece destination selection.
 * - Recommends 0..N carousels strictly with 10 ordered images each (e.g. 20 slides => 2x10).
 * - Adapts bilingual ES/EN titles, descriptions, hashtags, SEO tags, covers & SRT ES/EN per selected network.
 * - Never generates proposals or spends AI credits for unselected networks or unchanged digests.
 */

export const IMAGES_PER_CAROUSEL = 10;

const SRT_TIMESTAMP_RE = /^\d{2}:\d{2}:\d{2},\d{3}\s+-->\s+\d{2}:\d{2}:\d{2},\d{3}$/;

export function sha256Text(text) {
  return createHash('sha256').update(String(text ?? ''), 'utf8').digest('hex');
}

/**
 * Validate SRT structure and timestamps without storing full SRT in long-term DB.
 * Never invents timestamps from a raw script.
 */
export function validateSrtContent(srtText) {
  if (typeof srtText !== 'string' || srtText.trim().length === 0) {
    return { valid: false, cueCount: 0, reason: 'EMPTY_SRT' };
  }
  const blocks = srtText.trim().replace(/\r\n/g, '\n').split(/\n{2,}/);
  let validCues = 0;
  for (const block of blocks) {
    const lines = block.split('\n').map(l => l.trim()).filter(Boolean);
    if (lines.length < 3) return { valid: false, cueCount: validCues, reason: 'MALFORMED_SRT_BLOCK' };
    if (!/^\d+$/.test(lines[0])) return { valid: false, cueCount: validCues, reason: 'INVALID_CUE_INDEX' };
    if (!SRT_TIMESTAMP_RE.test(lines[1])) return { valid: false, cueCount: validCues, reason: 'INVALID_SRT_TIMESTAMP' };
    validCues += 1;
  }
  return { valid: validCues > 0, cueCount: validCues, digest: sha256Text(srtText), reason: 'OK' };
}

/**
 * Extract lightweight thematic keywords from a script (ephemerally in memory).
 */
export function extractScriptSignals(scriptText, theme = '') {
  const clean = String(scriptText ?? '').trim();
  const words = clean
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(w => w.length >= 4);
  const stopWords = new Set(['para', 'como', 'este', 'esta', 'esto', 'sobre', 'pero', 'cuando', 'donde', 'porque', 'with', 'that', 'this', 'from', 'have', 'they', 'will']);
  const freq = new Map();
  for (const w of words) {
    if (stopWords.has(w)) continue;
    freq.set(w, (freq.get(w) ?? 0) + 1);
  }
  const topKeywords = [...freq.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([w]) => w);

  const paragraphs = clean.split(/\n{2,}/).map(p => p.trim()).filter(Boolean);
  const wordCount = clean ? clean.split(/\s+/).length : 0;
  return {
    theme: theme || (topKeywords[0] ?? 'tema-editorial'),
    wordCount,
    sectionCount: paragraphs.length,
    topKeywords,
    hookPreview: paragraphs[0]?.slice(0, 120) ?? ''
  };
}

function buildPlatformAdaptation({ platform, signals, piece, dossier, targetLanguage = 'es', aiOverride = null }) {
  const resolvedLang = ['es', 'en', 'vi'].includes(String(targetLanguage || '').toLowerCase()) ? String(targetLanguage).toLowerCase() : 'es';
  const baseTitle = aiOverride?.title ?? `${signals.theme}: ${piece.label ?? 'Pieza editorial'}`;
  const tags = signals.topKeywords.slice(0, 5);
  const hashtags = tags.map(t => `#${t.replace(/\s+/g, '')}`);

  const hasCover = Boolean(piece.coverDigest);
  const hasSrtEs = piece.captions?.es === 'confirmed';
  const hasSrtEn = piece.captions?.en === 'confirmed';
  const hasSrtVi = piece.captions?.vi === 'confirmed';

  if (platform === 'youtube') {
    const titleEs = `${baseTitle}`.slice(0, 90);
    const titleEn = `${signals.theme} — ${piece.label ?? 'Editorial Short'}`.slice(0, 90);
    const titleVi = `${signals.theme} — ${piece.label ?? 'Video ngắn'}`.slice(0, 90);
    return {
      platform: 'youtube',
      targetLanguage: resolvedLang,
      format: piece.format === 'photos' ? 'community' : 'short',
      titleEs,
      titleEn,
      titleVi,
      descriptionEs: `${signals.hookPreview}\n\nObjetivo: ${dossier.objective}\n#Shorts ${hashtags.slice(0, 3).join(' ')}`.trim(),
      descriptionEn: `English localization for ${signals.theme}. Original audio preserved.\n#Shorts ${hashtags.slice(0, 3).join(' ')}`.trim(),
      descriptionVi: `Nội dung tiếng Việt cho ${signals.theme}. Giữ nguyên âm thanh gốc.\n#Shorts ${hashtags.slice(0, 3).join(' ')}`.trim(),
      hashtags: ['#Shorts', ...hashtags.slice(0, 3)],
      seoTags: [...tags, dossier.theme.toLowerCase()],
      coverGuidance: hasCover ? 'Usar portada verificada entregada por el creador (validar soporte API de miniatura Shorts).' : 'Portada pendiente; usar fotograma o carga manual en YouTube Studio.',
      captionsStatus: { es: piece.captions?.es ?? 'missing', en: piece.captions?.en ?? 'missing', vi: piece.captions?.vi ?? 'missing' },
      captionsRequiredForRelease: piece.format !== 'photos' && !piece.musicOnly,
      captionsReady: piece.format === 'photos' || Boolean(piece.musicOnly) || (hasSrtEs && hasSrtEn),
      audioPolicy: 'preserve_original_voice',
      manualSteps: (piece.musicOnly || (hasSrtEs && hasSrtEn)) ? [] : ['Adjuntar y confirmar archivos SRT ES y EN obligatorios para YouTube Shorts.']
    };
  }

  if (platform === 'instagram') {
    const isCarousel = piece.format === 'photos';
    return {
      platform: 'instagram',
      format: isCarousel ? 'photos' : 'reel',
      titleEs: baseTitle.slice(0, 80),
      titleEn: `${signals.theme} (${piece.label ?? 'IG'})`.slice(0, 80),
      descriptionEs: `${signals.hookPreview}\n\n¿Qué opinas sobre ${dossier.theme}? ${hashtags.join(' ')}`.trim(),
      descriptionEn: `${signals.theme} — key takeaways. ${hashtags.join(' ')}`.trim(),
      hashtags,
      seoTags: tags,
      coverGuidance: hasCover ? 'Portada local disponible para fotograma/portada oficial.' : 'Seleccionar fotograma de portada manualmente.',
      captionsStatus: { es: piece.captions?.es ?? 'missing', en: piece.captions?.en ?? 'missing', note: 'IG no usa pista SRT independiente en flujo ordinario; usar subtítulos incrustados o nativos.' },
      audioPolicy: 'preserve_original_voice',
      manualSteps: isCarousel ? ['Publicación de carrusel IG de 10 imágenes requiere flujo manual oficial (Zero Storage / API).'] : []
    };
  }

  if (platform === 'tiktok') {
    return {
      platform: 'tiktok',
      format: piece.format === 'photos' ? 'photos' : 'reel',
      titleEs: baseTitle.slice(0, 80),
      titleEn: `${signals.theme} (${piece.label ?? 'TikTok'})`.slice(0, 80),
      descriptionEs: `${signals.hookPreview.slice(0, 140)} ${hashtags.slice(0, 4).join(' ')}`.trim(),
      descriptionEn: `${signals.theme} highlights ${hashtags.slice(0, 4).join(' ')}`.trim(),
      hashtags: hashtags.slice(0, 4),
      seoTags: tags,
      coverGuidance: hasCover ? 'Portada disponible (en borrador TikTok se selecciona manualmente; fotograma Direct Post solo si aprobado).' : 'Elegir portada en borrador TikTok.',
      captionsStatus: { es: piece.captions?.es ?? 'missing', en: piece.captions?.en ?? 'missing', note: 'TikTok no usa pista SRT independiente; preferir subtítulos incrustados o nativos.' },
      audioPolicy: 'preserve_original_voice',
      manualSteps: ['Verificar elegibilidad y aprobación oficial de TikTok Content Posting API antes de publicación directa.']
    };
  }

  // facebook
  return {
    platform: 'facebook',
    format: piece.format === 'photos' ? 'photos' : 'reel',
    titleEs: baseTitle.slice(0, 100),
    titleEn: `${signals.theme} — ${piece.label ?? 'Facebook'}`.slice(0, 100),
    descriptionEs: `${signals.hookPreview}\n\n${dossier.focus}\n${hashtags.slice(0, 4).join(' ')}`.trim(),
    descriptionEn: `${signals.theme} — ${dossier.focus}\n${hashtags.slice(0, 4).join(' ')}`.trim(),
    hashtags: hashtags.slice(0, 4),
    seoTags: tags,
    coverGuidance: hasCover ? 'Portada lista para adjuntar si el endpoint oficial del formato la admite.' : 'Sin portada; usar fotograma del video.',
    captionsStatus: { es: piece.captions?.es ?? 'missing', en: piece.captions?.en ?? 'missing' },
    audioPolicy: 'preserve_original_voice',
    manualSteps: []
  };
}

export class EditorialIntelligenceEngine {
  constructor({ brain = null, calendar = null, nowFn = () => new Date() } = {}) {
    this.brain = brain;
    this.calendar = calendar;
    this.nowFn = nowFn;
    this.dossiers = new Map(); // dossierId -> dossier
    this.proposalCache = new Map(); // cacheKey -> proposalResult
  }

  /**
   * Step 1 (Mandatory): Register script first before attaching videos or generating proposals.
   * Persists ONLY metadata, version, digest, and extracted thematic signals (never raw media).
   */
  createDossier({
    channelId,
    theme,
    focus = '',
    objective = '',
    language = 'es',
    scriptText,
    defaultSelectedPlatforms = []
  }) {
    requireThat(typeof channelId === 'string' && channelId.length > 0, 'INVALID_CHANNEL', 'channelId required');
    requireThat(typeof scriptText === 'string' && scriptText.trim().length >= 20,
      'SCRIPT_REQUIRED', 'A complete script (guion) is mandatory before editorial proposals');
    requireThat(typeof theme === 'string' && theme.trim().length > 0, 'THEME_REQUIRED', 'Theme is required');
    for (const p of defaultSelectedPlatforms) {
      requireThat(Platforms.includes(p), 'UNSUPPORTED_PLATFORM', `Unsupported platform: ${p}`);
    }

    const dossierId = randomUUID();
    const signals = extractScriptSignals(scriptText, theme);
    const scriptDigest = sha256Text(scriptText);

    const dossier = {
      dossierId,
      channelId,
      theme: theme.trim(),
      focus: String(focus).trim(),
      objective: String(objective).trim(),
      language,
      scriptVersion: 1,
      scriptDigest,
      signals,
      needsReReview: false,
      defaultSelectedPlatforms: [...new Set(defaultSelectedPlatforms)],
      videos: [],
      carousels: [],
      createdAt: this.nowFn().toISOString(),
      updatedAt: this.nowFn().toISOString()
    };

    this.dossiers.set(dossierId, dossier);
    return { ...dossier };
  }

  /**
   * Update the script of an existing dossier (increments version and flags re-review if changed).
   */
  updateScript(dossierId, { scriptText, theme = null, focus = null, objective = null }) {
    const dossier = this.dossiers.get(dossierId);
    requireThat(dossier, 'NOT_FOUND', `Dossier ${dossierId} not found`);
    requireThat(typeof scriptText === 'string' && scriptText.trim().length >= 20,
      'SCRIPT_REQUIRED', 'Updated script text is required');
    const nextDigest = sha256Text(scriptText);
    if (nextDigest === dossier.scriptDigest) {
      return { changed: false, scriptVersion: dossier.scriptVersion, needsReReview: dossier.needsReReview };
    }
    dossier.scriptVersion += 1;
    dossier.scriptDigest = nextDigest;
    if (theme) dossier.theme = theme.trim();
    if (focus !== null) dossier.focus = String(focus).trim();
    if (objective !== null) dossier.objective = String(objective).trim();
    dossier.signals = extractScriptSignals(scriptText, dossier.theme);
    dossier.needsReReview = true;
    dossier.updatedAt = this.nowFn().toISOString();
    return { changed: true, scriptVersion: dossier.scriptVersion, needsReReview: true };
  }

  /**
   * Step 2: Attach a variable number of videos (0, 1, 5, 6, 7, 8...) with explicit per-piece destinations.
   */
  attachVideos(dossierId, videos = []) {
    const dossier = this.dossiers.get(dossierId);
    requireThat(dossier, 'NOT_FOUND', `Dossier ${dossierId} not found`);
    requireThat(Array.isArray(videos), 'INVALID_VIDEOS', 'videos must be an array (may be empty)');

    const attached = videos.map((v, idx) => {
      requireThat(/^[a-f0-9]{64}$/i.test(v.contentDigest ?? ''), 'INVALID_DIGEST',
        `Video #${idx + 1} requires a valid SHA-256 contentDigest`);
      const selectedPlatforms = Array.isArray(v.selectedPlatforms)
        ? [...new Set(v.selectedPlatforms)]
        : [...dossier.defaultSelectedPlatforms];
      for (const p of selectedPlatforms) {
        requireThat(Platforms.includes(p), 'UNSUPPORTED_PLATFORM', `Unsupported platform: ${p}`);
      }

      const srtEsCheck = v.srtEsText ? validateSrtContent(v.srtEsText) : null;
      const srtEnCheck = v.srtEnText ? validateSrtContent(v.srtEnText) : null;

      return {
        pieceId: v.pieceId ?? `vid-${idx + 1}-${randomUUID().slice(0, 6)}`,
        label: v.label ?? `Video ${idx + 1}`,
        format: v.format ?? 'reel',
        contentDigest: v.contentDigest.toLowerCase(),
        byteCount: Number(v.byteCount ?? 0),
        durationSeconds: typeof v.durationSeconds === 'number' ? v.durationSeconds : null,
        coverDigest: v.coverDigest ?? null,
        captions: {
          es: srtEsCheck?.valid ? 'confirmed' : (v.captions?.es ?? 'missing'),
          en: srtEnCheck?.valid ? 'confirmed' : (v.captions?.en ?? 'missing')
        },
        srtDigests: {
          es: srtEsCheck?.digest ?? null,
          en: srtEnCheck?.digest ?? null
        },
        selectedPlatforms
      };
    });

    dossier.videos = attached;
    dossier.updatedAt = this.nowFn().toISOString();
    return { dossierId, videoCount: attached.length, videos: attached };
  }

  /**
   * Attach owner-supplied carousels, strictly validating 10 ordered image digests per carousel.
   */
  attachCarousels(dossierId, carousels = []) {
    const dossier = this.dossiers.get(dossierId);
    requireThat(dossier, 'NOT_FOUND', `Dossier ${dossierId} not found`);
    requireThat(Array.isArray(carousels), 'INVALID_CAROUSELS', 'carousels must be an array');

    const attached = carousels.map((c, idx) => {
      requireThat(Array.isArray(c.imageDigests) && c.imageDigests.length === IMAGES_PER_CAROUSEL,
        'INVALID_CAROUSEL', `Carousel #${idx + 1} must contain exactly ${IMAGES_PER_CAROUSEL} ordered image digests`);
      const combinedDigest = carouselDigest(c.imageDigests);
      const selectedPlatforms = Array.isArray(c.selectedPlatforms)
        ? [...new Set(c.selectedPlatforms)]
        : [...dossier.defaultSelectedPlatforms];
      for (const p of selectedPlatforms) {
        requireThat(Platforms.includes(p), 'UNSUPPORTED_PLATFORM', `Unsupported platform: ${p}`);
      }
      return {
        pieceId: c.pieceId ?? `car-${idx + 1}-${randomUUID().slice(0, 6)}`,
        label: c.label ?? `Carrusel ${idx + 1}`,
        format: 'photos',
        contentDigest: combinedDigest,
        components: c.imageDigests.map((digest, i) => ({ order: i + 1, digest })),
        coverDigest: c.imageDigests[0],
        selectedPlatforms
      };
    });

    dossier.carousels = attached;
    dossier.updatedAt = this.nowFn().toISOString();
    return { dossierId, carouselCount: attached.length, carousels: attached };
  }

  /**
   * Recommend how many carousels to produce (0, 1, 2, 3...) based on script depth and desired slides.
   * Enforces strictly 10 images per carousel (e.g. 20 slides => 2 carousels of 10, never 1 of 20).
   */
  recommendCarousels(dossierId, { desiredSlideCount = null, allowZero = true } = {}) {
    const dossier = this.dossiers.get(dossierId);
    requireThat(dossier, 'NOT_FOUND', `Dossier ${dossierId} not found`);

    const { signals } = dossier;
    let totalSlides;
    if (typeof desiredSlideCount === 'number') {
      totalSlides = Math.max(0, Math.floor(desiredSlideCount));
    } else if (signals.wordCount < 45 && allowZero) {
      totalSlides = 0;
    } else if (signals.sectionCount >= 4 || signals.wordCount >= 180) {
      totalSlides = 20; // 2 carousels of 10
    } else {
      totalSlides = 10; // 1 carousel of 10
    }

    const recommendedCount = totalSlides === 0 ? 0 : Math.ceil(totalSlides / IMAGES_PER_CAROUSEL);
    const carousels = Array.from({ length: recommendedCount }, (_, cIdx) => ({
      carouselNumber: cIdx + 1,
      imagesRequired: IMAGES_PER_CAROUSEL,
      titleSuggestion: `${dossier.theme} — Parte ${cIdx + 1}`,
      targetPlatformsSuggested: ['facebook', 'instagram'],
      slides: Array.from({ length: IMAGES_PER_CAROUSEL }, (__, sIdx) => ({
        order: sIdx + 1,
        role: sIdx === 0 ? 'portada_gancho' : (sIdx === 9 ? 'cierre_llamado_accion' : `desarrollo_${sIdx}`),
        keywordFocus: signals.topKeywords[(cIdx * 3 + sIdx) % Math.max(1, signals.topKeywords.length)] ?? dossier.theme
      }))
    }));

    return {
      dossierId,
      recommendedCarouselCount: recommendedCount,
      imagesPerCarousel: IMAGES_PER_CAROUSEL,
      carouselVideoRecommended: recommendedCount > 0,
      rationale: recommendedCount === 0
        ? 'El guion es breve; no se recomienda producir carruseles adicionales si no aportan valor.'
        : `Se recomiendan ${recommendedCount} carrusel(es) de exactamente ${IMAGES_PER_CAROUSEL} imágenes ordenadas cada uno (y 1 video de carrusel opcional).`,
      carousels
    };
  }

  /**
   * Generate platform-adapted editorial proposals ONLY for explicitly selected networks per piece.
   * Uses cache to avoid redundant AI calls/credit consumption.
   */
  async generateEditorialProposals(dossierId, {
    useAi = false,
    maxBudgetUsd = 0,
    targetDate = null,
    targetLanguage = null,
    targetMarkets = ['GLOBAL'],
    marketTimezone = 'UTC',
    operatorTimezone = 'America/Lima'
  } = {}) {
    const dossier = this.dossiers.get(dossierId);
    requireThat(dossier, 'NOT_FOUND', `Dossier ${dossierId} not found`);
    const resolvedLang = ['es', 'en', 'vi'].includes(String(targetLanguage || dossier.language || '').toLowerCase()) ? String(targetLanguage || dossier.language).toLowerCase() : 'es';

    const allPieces = [...dossier.videos, ...dossier.carousels];
    const cacheKey = sha256Text({
      dossierId,
      scriptVersion: dossier.scriptVersion,
      scriptDigest: dossier.scriptDigest,
      targetLanguage: resolvedLang,
      useAi,
      targetDate,
      pieces: allPieces.map(p => ({ pieceId: p.pieceId, digest: p.contentDigest, platforms: p.selectedPlatforms, captions: p.captions }))
    });

    if (this.proposalCache.has(cacheKey)) {
      return { ...this.proposalCache.get(cacheKey), fromCache: true, aiTokensConsumed: 0, costUsd: 0 };
    }

    let aiGuidance = null;
    let aiTokens = 0;
    let aiCost = 0;

    // Only invoke AI once for the whole dossier if requested AND at least one piece has selected platforms
    const hasSelectedDestinations = allPieces.some(p => p.selectedPlatforms.length > 0);
    if (useAi && this.brain && hasSelectedDestinations) {
      aiGuidance = await this.brain.collaborate({
        channelId: dossier.channelId,
        taskType: 'editorial_copy',
        triggerEvent: 'new_script',
        redactedBrief: `Tema: ${dossier.theme}. Enfoque: ${dossier.focus}. Objetivo: ${dossier.objective}. Palabras clave: ${dossier.signals.topKeywords.join(', ')}. Piezas: ${allPieces.length}.`,
        sourceDigest: dossier.scriptDigest,
        maxBudgetUsd,
        collaborative: false
      });
      aiTokens = aiGuidance.tokensUsedThisCall ?? 0;
      aiCost = aiGuidance.costUsdThisCall ?? 0;
    }

    const pieceProposals = allPieces.map(piece => {
      // Strictly skip unselected networks
      const adaptations = {};
      for (const platform of piece.selectedPlatforms) {
        adaptations[platform] = buildPlatformAdaptation({
          platform,
          signals: dossier.signals,
          piece,
          dossier,
          targetLanguage: resolvedLang
        });
      }

      const scheduleRecommendation = (this.calendar && targetDate && piece.selectedPlatforms.length > 0)
        ? this.calendar.recommendSlots({
          channelId: dossier.channelId,
          date: targetDate,
          selectedPlatforms: piece.selectedPlatforms,
          targetMarkets,
          marketTimezone,
          operatorTimezone,
          channelThemes: [dossier.theme, ...dossier.signals.topKeywords]
        })
        : null;

      return {
        pieceId: piece.pieceId,
        label: piece.label,
        format: piece.format,
        contentDigest: piece.contentDigest,
        selectedPlatforms: [...piece.selectedPlatforms],
        skippedPlatforms: Platforms.filter(p => !piece.selectedPlatforms.includes(p)),
        adaptations,
        scheduleRecommendation,
        humanApprovalRequired: true
      };
    });

    const carouselPlan = this.recommendCarousels(dossierId);

    const result = {
      dossierId,
      channelId: dossier.channelId,
      theme: dossier.theme,
      scriptVersion: dossier.scriptVersion,
      fromCache: false,
      aiMode: aiGuidance ? aiGuidance.mode : 'deterministic_only',
      aiTokensConsumed: aiTokens,
      costUsd: aiCost,
      carouselPlan,
      pieceProposals,
      missingAssetsChecklist: this._computeMissingAssets(dossier),
      generatedAt: this.nowFn().toISOString()
    };

    this.proposalCache.set(cacheKey, result);
    return result;
  }

  _computeMissingAssets(dossier) {
    const missing = [];
    if (dossier.videos.length === 0) {
      missing.push('Aún no se han adjuntado videos derivados del guion (flujo permitido en producción).');
    }
    for (const v of dossier.videos) {
      if (!v.coverDigest) missing.push(`${v.label}: portada opcional no adjuntada.`);
      if (v.selectedPlatforms.includes('youtube') && (v.captions.es !== 'confirmed' || v.captions.en !== 'confirmed')) {
        missing.push(`${v.label}: faltan subtítulos SRT ES/EN confirmados obligatorios para YouTube Shorts.`);
      }
    }
    return missing;
  }
}
