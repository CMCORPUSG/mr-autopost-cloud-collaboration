import { requireThat } from '../core/errors.js';

/**
 * MR AUTOPOST CLOUD — Intelligent Channel & Audience Analyzer (Phase 04)
 *
 * Strictly isolated per channelId and instanceId.
 * Evaluates audience geography, active hours (IANA + DST), views, averaged retention,
 * interactions, growth, followers, format performance, public trends/competition,
 * and historical results.
 * Distinguishes official_api data, public_signal, estimates, and unavailable (N/D).
 * Consumes ZERO AI tokens for metric ingestion and statistical aggregation.
 */

export const METRIC_WINDOWS = Object.freeze(['24h', '72h', '7d', '30d']);
export const DATA_ORIGINS = Object.freeze(['official_api', 'public_signal', 'estimate', 'unavailable']);
export const ANALYSIS_FORMATS = Object.freeze(['reel', 'short', 'photos', 'community', 'long_video']);

const MULTI_TIMEZONE_COUNTRIES = new Set(['US', 'CA', 'BR', 'MX', 'AU', 'RU']);

export function convertHourBetweenZones({ dateIso, fromZone, toZone }) {
  const date = new Date(dateIso);
  requireThat(Number.isFinite(date.getTime()), 'INVALID_DATE', 'Valid ISO timestamp required');
  const formatInZone = (tz) => {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }).formatToParts(date);
    const get = (type) => parts.find(p => p.type === type)?.value ?? '00';
    return {
      zone: tz,
      date: `${get('year')}-${get('month')}-${get('day')}`,
      time: `${get('hour')}:${get('minute')}`,
      hour: Number(get('hour'))
    };
  };
  return {
    utc: date.toISOString(),
    market: formatInZone(fromZone),
    operator: formatInZone(toZone)
  };
}

function classifyEvidence(sampleSize) {
  if (sampleSize === 0) return 'none';
  if (sampleSize < 20) return 'low_evidence';
  if (sampleSize < 30) return 'moderate_evidence';
  return 'high_evidence';
}

export class ChannelAnalyzer {
  constructor({ instanceId = 'default-instance', nowFn = () => new Date() } = {}) {
    this.instanceId = instanceId;
    this.nowFn = nowFn;
    this.channels = new Map(); // channelId -> channelConfig
    this.publications = new Map(); // channelId -> Array<metricRecord>
    this.audienceSnapshots = new Map(); // channelId -> Array<audienceSnapshot>
    this.publicSignals = new Map(); // channelId -> Array<publicTrendOrCompetitorSignal>
  }

  registerChannel({
    channelId,
    operatorTimezone = 'America/Lima',
    configuredTargetMarkets = [],
    defaultTopicCountry = null,
    primaryLanguage = 'es'
  }) {
    requireThat(typeof channelId === 'string' && channelId.length > 0, 'INVALID_CHANNEL', 'channelId required');
    const config = {
      channelId,
      instanceId: this.instanceId,
      operatorTimezone,
      configuredTargetMarkets: [...configuredTargetMarkets],
      defaultTopicCountry,
      primaryLanguage,
      registeredAt: this.nowFn().toISOString()
    };
    this.channels.set(channelId, config);
    if (!this.publications.has(channelId)) this.publications.set(channelId, []);
    if (!this.audienceSnapshots.has(channelId)) this.audienceSnapshots.set(channelId, []);
    if (!this.publicSignals.has(channelId)) this.publicSignals.set(channelId, []);
    return config;
  }

  _requireChannel(channelId) {
    const channel = this.channels.get(channelId);
    requireThat(channel, 'CHANNEL_NOT_FOUND', `Channel ${channelId} is not registered in this instance`);
    return channel;
  }

  /**
   * Ingest an official-API publication metric snapshot (0 AI tokens).
   * Rejects cross-channel records and enforces explicit dataOrigin & observation window.
   */
  recordPublicationMetrics(channelId, record) {
    this._requireChannel(channelId);
    requireThat(record && typeof record === 'object', 'INVALID_RECORD', 'Metric record required');
    requireThat(!record.channelId || record.channelId === channelId, 'CROSS_CHANNEL_DENIED',
      'Metric record channelId does not match target channel');
    requireThat(METRIC_WINDOWS.includes(record.window), 'INVALID_WINDOW',
      `Window must be one of: ${METRIC_WINDOWS.join(', ')}`);
    requireThat(ANALYSIS_FORMATS.includes(record.format), 'INVALID_FORMAT',
      `Format must be one of: ${ANALYSIS_FORMATS.join(', ')}`);
    requireThat(DATA_ORIGINS.includes(record.dataOrigin ?? 'official_api'), 'INVALID_DATA_ORIGIN',
      'Invalid dataOrigin');

    const normalized = {
      channelId,
      publicationId: String(record.publicationId),
      platform: String(record.platform),
      format: record.format,
      window: record.window,
      topic: record.topic ?? 'general',
      publishedAt: record.publishedAt ?? this.nowFn().toISOString(),
      observedAt: record.observedAt ?? this.nowFn().toISOString(),
      dataOrigin: record.dataOrigin ?? 'official_api',
      isFinal: record.isFinal !== false,
      trafficType: record.trafficType ?? 'organic', // 'organic' | 'paid' | 'mixed_unseparated'
      views: typeof record.views === 'number' ? record.views : null,
      reach: typeof record.reach === 'number' ? record.reach : null,
      retentionPct: typeof record.retentionPct === 'number' ? record.retentionPct : null,
      avgWatchSeconds: typeof record.avgWatchSeconds === 'number' ? record.avgWatchSeconds : null,
      interactions: typeof record.interactions === 'number' ? record.interactions : null,
      followersDelta: typeof record.followersDelta === 'number' ? record.followersDelta : null,
      publishedHourUtc: Number.isInteger(record.publishedHourUtc) ? record.publishedHourUtc : null
    };

    this.publications.get(channelId).push(normalized);
    return normalized;
  }

  /**
   * Ingest official aggregated audience snapshot (countries, regions, active hours, followers).
   * Never stores individual viewer PII.
   */
  recordAudienceSnapshot(channelId, snapshot) {
    this._requireChannel(channelId);
    requireThat(snapshot && typeof snapshot === 'object', 'INVALID_SNAPSHOT', 'Audience snapshot required');
    requireThat(!snapshot.channelId || snapshot.channelId === channelId, 'CROSS_CHANNEL_DENIED',
      'Audience snapshot channelId mismatch');
    requireThat(!snapshot.viewerEmails && !snapshot.individualViewers, 'PII_FORBIDDEN',
      'Individual viewer data is strictly forbidden');

    const entry = {
      channelId,
      platform: String(snapshot.platform),
      observedAt: snapshot.observedAt ?? this.nowFn().toISOString(),
      dataOrigin: snapshot.dataOrigin ?? 'official_api',
      populationType: snapshot.populationType ?? 'viewers', // 'viewers' | 'followers'
      totalFollowers: typeof snapshot.totalFollowers === 'number' ? snapshot.totalFollowers : null,
      countries: Array.isArray(snapshot.countries) ? snapshot.countries.map(c => ({
        countryCode: String(c.countryCode).toUpperCase(),
        region: c.region ?? null,
        sharePct: Number(c.sharePct),
        timezone: c.timezone ?? null
      })) : [],
      activeHoursUtc: Array.isArray(snapshot.activeHoursUtc) ? [...snapshot.activeHoursUtc] : []
    };

    this.audienceSnapshots.get(channelId).push(entry);
    return entry;
  }

  /**
   * Ingest strictly public/authorized competition or trend signals.
   */
  recordPublicSignal(channelId, signal) {
    this._requireChannel(channelId);
    requireThat(signal && signal.sourceType === 'public_signal', 'PRIVATE_COMPETITOR_DATA_FORBIDDEN',
      'Only verifiable public_signal sources are permitted for competition and trends');
    requireThat(typeof signal.source === 'string' && signal.source.length > 0, 'SOURCE_REQUIRED',
      'Verifiable source attribution required');
    const entry = {
      channelId,
      kind: signal.kind ?? 'trend', // 'trend' | 'competitor_public'
      topic: String(signal.topic ?? ''),
      market: signal.market ?? 'GLOBAL',
      source: signal.source,
      sourceType: 'public_signal',
      observedAt: signal.observedAt ?? this.nowFn().toISOString(),
      summary: String(signal.summary ?? '')
    };
    this.publicSignals.get(channelId).push(entry);
    return entry;
  }

  /**
   * Produce a complete, honest, channel-isolated intelligence report (0 AI tokens).
   */
  analyzeChannel(channelId, { window = '7d', platform = null, organicOnly = true, referenceDateIso = null } = {}) {
    const channel = this._requireChannel(channelId);
    requireThat(METRIC_WINDOWS.includes(window), 'INVALID_WINDOW', `Invalid window: ${window}`);

    const allRecords = this.publications.get(channelId) ?? [];
    const filtered = allRecords.filter(r =>
      r.window === window &&
      (!platform || r.platform === platform) &&
      (!organicOnly || r.trafficType !== 'paid')
    );

    const sampleSize = filtered.length;
    const evidenceLevel = classifyEvidence(sampleSize);

    // Aggregate core KPIs honestly: average retention (never sum!), N/D when missing
    const viewsVals = filtered.map(r => r.views).filter(v => typeof v === 'number');
    const retentionVals = filtered.map(r => r.retentionPct).filter(v => typeof v === 'number');
    const interactionVals = filtered.map(r => r.interactions).filter(v => typeof v === 'number');
    const growthVals = filtered.map(r => r.followersDelta).filter(v => typeof v === 'number');
    const officialCount = filtered.filter(r => r.dataOrigin === 'official_api').length;
    const partialCount = filtered.filter(r => !r.isFinal).length;

    const avg = (arr) => arr.length > 0
      ? Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(2))
      : null;
    const sum = (arr) => arr.length > 0
      ? Number(arr.reduce((a, b) => a + b, 0).toFixed(2))
      : null;

    // Performance by format
    const byFormat = {};
    for (const fmt of ANALYSIS_FORMATS) {
      const subset = filtered.filter(r => r.format === fmt);
      if (subset.length === 0) continue;
      const fmtViews = subset.map(r => r.views).filter(v => typeof v === 'number');
      const fmtRet = subset.map(r => r.retentionPct).filter(v => typeof v === 'number');
      const fmtInt = subset.map(r => r.interactions).filter(v => typeof v === 'number');
      byFormat[fmt] = {
        sampleSize: subset.length,
        avgViews: avg(fmtViews) ?? 'N/D',
        avgRetentionPct: avg(fmtRet) ?? 'N/D',
        avgInteractions: avg(fmtInt) ?? 'N/D',
        evidenceLevel: classifyEvidence(subset.length),
        dataOrigin: subset.every(r => r.dataOrigin === 'official_api') ? 'official_api' : 'mixed'
      };
    }

    // Audience geography & market detection (distinguishing observed vs configured target vs topic)
    const snapshots = (this.audienceSnapshots.get(channelId) ?? [])
      .filter(s => !platform || s.platform === platform);
    const latestSnapshot = snapshots[snapshots.length - 1] ?? null;
    const observedMarkets = [];
    const timezoneHypotheses = [];

    if (latestSnapshot && latestSnapshot.countries.length > 0) {
      for (const c of latestSnapshot.countries) {
        const needsRegionalTz = MULTI_TIMEZONE_COUNTRIES.has(c.countryCode) && !c.timezone;
        observedMarkets.push({
          countryCode: c.countryCode,
          region: c.region,
          sharePct: c.sharePct,
          timezone: c.timezone ?? 'N/D',
          dataOrigin: latestSnapshot.dataOrigin,
          populationType: latestSnapshot.populationType
        });
        if (needsRegionalTz) {
          timezoneHypotheses.push({
            countryCode: c.countryCode,
            note: `País multi-huso (${c.countryCode}) sin detalle regional; no se extrapola una única zona horaria. Validar mediante experimentos.`,
            dataOrigin: 'estimate'
          });
        }
      }
      observedMarkets.sort((a, b) => b.sharePct - a.sharePct);
    }

    // Active hours mapped to operator timezone (IANA + DST)
    const refIso = referenceDateIso ?? this.nowFn().toISOString();
    const refDay = refIso.slice(0, 10);
    const activeHourRecommendations = [];
    if (latestSnapshot && latestSnapshot.activeHoursUtc.length > 0) {
      const primaryTz = observedMarkets.find(m => m.timezone && m.timezone !== 'N/D')?.timezone ?? 'UTC';
      for (const utcHour of latestSnapshot.activeHoursUtc.slice(0, 3)) {
        const hh = String(utcHour).padStart(2, '0');
        const converted = convertHourBetweenZones({
          dateIso: `${refDay}T${hh}:00:00.000Z`,
          fromZone: primaryTz,
          toZone: channel.operatorTimezone
        });
        activeHourRecommendations.push({
          utcHour,
          marketTime: converted.market,
          operatorTime: converted.operator,
          dataOrigin: latestSnapshot.dataOrigin,
          confidence: evidenceLevel
        });
      }
    }

    const signals = this.publicSignals.get(channelId) ?? [];

    return {
      channelId,
      instanceId: this.instanceId,
      window,
      platform: platform ?? 'all',
      organicOnly,
      aiTokensConsumed: 0,
      sampleSize,
      evidenceLevel,
      dataCompleteness: {
        officialRecords: officialCount,
        partialDelayedRecords: partialCount,
        hasOfficialAudienceData: latestSnapshot !== null
      },
      kpis: {
        totalViews: { value: sum(viewsVals) ?? 'N/D', dataOrigin: viewsVals.length ? 'official_api' : 'unavailable' },
        avgViews: { value: avg(viewsVals) ?? 'N/D', denominator: viewsVals.length, dataOrigin: viewsVals.length ? 'official_api' : 'unavailable' },
        avgRetentionPct: { value: avg(retentionVals) ?? 'N/D', denominator: retentionVals.length, dataOrigin: retentionVals.length ? 'official_api' : 'unavailable' },
        avgInteractions: { value: avg(interactionVals) ?? 'N/D', denominator: interactionVals.length, dataOrigin: interactionVals.length ? 'official_api' : 'unavailable' },
        followersGrowth: { value: sum(growthVals) ?? 'N/D', denominator: growthVals.length, dataOrigin: growthVals.length ? 'official_api' : 'unavailable' },
        totalFollowers: {
          value: latestSnapshot?.totalFollowers ?? 'N/D',
          dataOrigin: latestSnapshot?.totalFollowers != null ? latestSnapshot.dataOrigin : 'unavailable'
        }
      },
      byFormat,
      markets: {
        configuredTargetMarkets: channel.configuredTargetMarkets,
        defaultTopicCountry: channel.defaultTopicCountry ?? 'N/D',
        observedAudienceMarkets: observedMarkets,
        timezoneHypotheses,
        operatorTimezone: channel.operatorTimezone
      },
      activeHours: activeHourRecommendations,
      publicCompetitionAndTrends: signals.map(s => ({ ...s })),
      caveats: [
        ...(sampleSize < 20 ? ['Muestra pequeña (<20 publicaciones comparables): usar horarios base y validar con pruebas editoriales.'] : []),
        ...(partialCount > 0 ? [`${partialCount} registros corresponden a métricas parciales/tardías aún no definitivas.`] : []),
        ...(latestSnapshot === null ? ['Sin instantánea oficial de audiencia geográfica: campos de país/horario marcados como N/D.'] : []),
        'Ninguna métrica garantiza viralidad; las correlaciones requieren validación humana.'
      ],
      generatedAt: this.nowFn().toISOString()
    };
  }
}
