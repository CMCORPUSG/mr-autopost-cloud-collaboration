import { esc, card, button, badge, empty, platformLogo } from './components.js';
import { t, formatNumber, formatDate } from './i18n/index.js';

const NETWORKS = [['facebook', 'Facebook'], ['instagram', 'Instagram'], ['tiktok', 'TikTok'], ['youtube', 'YouTube']];
const AGENTS = { gemini: 'Gemini', muse: 'Muse AI Web', gpt: 'ChatGPT / GPT (Codex)', claude: 'Claude' };
const num = (v) => Number.isFinite(v) ? formatNumber(v) : '—';
const fmtDate = (val, timeZone = 'America/Lima') => formatDate(val, { timeZone });

const formatElapsed = (startedAt, nowMs = Date.now()) => {
  const start = typeof startedAt === 'number' ? startedAt : Date.parse(startedAt ?? '');
  if (!Number.isFinite(start)) return '';
  const sec = Math.max(0, Math.floor((nowMs - start) / 1000));
  const mm = String(Math.floor(sec / 60)).padStart(2, '0');
  const ss = String(sec % 60).padStart(2, '0');
  return `${mm}:${ss}`;
};

const icon = (key) => '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' + ({
  followers: '<circle cx="9" cy="8" r="3"/><path d="M3 20v-3a6 6 0 0 1 12 0v3M16 5a3 3 0 0 1 0 6m2 3a5 5 0 0 1 3 5"/>',
  posts: '<path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5"/>',
  views: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
  batch: '<rect x="4" y="5" width="16" height="14" rx="3"/><path d="M8 9h8m-8 4h8m-8 3h5"/>',
  play: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="m10 9 5 3-5 3Z"/>'
}[key] ?? '') + '</svg>';

function kpi(label, key, accounts) {
  const known = accounts.filter((a) => Number.isFinite(a[key]));
  const total = known.length ? known.reduce((s, a) => s + a[key], 0) : null;
  return '<article class="exec-kpi"><span class="exec-icon">' + icon(key) + '</span><div><span>' + esc(label) + '</span><strong>' + num(total) + '</strong><small>' + esc(t('dashboard.networksWithData', { count: known.length })) + '</small></div></article>';
}

function timeline(rows, reservations, now, timeZone) {
  const confirmed = rows.filter((r) => r.remote?.state === 'remote_scheduled' && Number.isFinite(r.at) && r.at > now);
  const remoteIds = new Set(confirmed.map((r) => r.remote?.remoteId).filter(Boolean));
  const official = reservations
    .filter((r) => r.network === 'youtube' && r.officialId && Number.isFinite(r.at) && r.at > now && !remoteIds.has(r.officialId))
    .map((r) => ({ ...r, title: 'YouTube Video', remote: { state: 'remote_scheduled' } }));
  const entries = [...confirmed, ...official].sort((a, b) => a.at - b.at).slice(0, 4);
  return entries.length
    ? '<div class="exec-list">' + entries.map((r) => '<div class="exec-list-row"><span class="exec-mini">' + platformLogo(r.network) + '</span><div><strong>' + esc(r.title || r.label || 'Post') + '</strong><small>' + esc(fmtDate(r.at, timeZone)) + ' · ' + esc(NETWORKS.find((x) => x[0] === r.network)?.[1] ?? r.network) + '</small></div>' + badge(t('dashboard.scheduledBadge'), 'ok') + '</div>').join('') + '</div>'
    : empty(t('dashboard.noUpcomingPosts'));
}

export function renderWelcomeHero({ officialMode = false, agents = [] } = {}) {
  const connectedAi = agents.filter((a) => a.connection === 'ON').length;
  return '<div class="exec-dashboard" data-welcome-onboarding="true">' +
    '<section class="welcome-hero">' +
      '<div class="welcome-hero__brand">' +
        '<img class="welcome-hero__logo welcome-hero__logo--dark" src="assets/logo-horizontal-dark.svg" alt="MR AUTOPOST CLOUD">' +
        '<img class="welcome-hero__logo welcome-hero__logo--light" src="assets/logo-horizontal-light.svg" alt="MR AUTOPOST CLOUD">' +
      '</div>' +
      '<span class="exec-eyebrow">' + esc(t('welcome.eyebrow')) + '</span>' +
      '<h1>' + esc(t('welcome.title')) + '</h1>' +
      '<p>' + esc(t('welcome.subtitle')) + '</p>' +
      '<div class="row">' +
        button(t('welcome.connectFirstChannel'), { accion: officialMode ? 'go:redes' : 'go:canales', variante: 'primary' }) +
        button(t('welcome.configureAi'), { accion: 'go:ia' }) +
      '</div>' +
      '<div class="welcome-grid">' +
        '<div class="welcome-stat"><small>' + esc(t('welcome.socialStatusLabel')) + '</small><strong>' + esc(t('welcome.socialStatusValue')) + '</strong></div>' +
        '<div class="welcome-stat"><small>' + esc(t('welcome.aiStatusLabel')) + '</small><strong>' + esc(connectedAi ? `${connectedAi}/4` : t('welcome.aiStatusValue')) + '</strong></div>' +
        '<div class="welcome-stat"><small>' + esc(t('welcome.statsStatusLabel')) + '</small><strong>' + esc(t('welcome.statsStatusValue')) + '</strong></div>' +
        '<div class="welcome-stat"><small>' + esc(t('welcome.scheduleStatusLabel')) + '</small><strong>' + esc(t('welcome.scheduleStatusValue')) + '</strong></div>' +
        '<div class="welcome-stat"><small>' + esc(t('welcome.requestsStatusLabel')) + '</small><strong>' + esc(t('welcome.requestsStatusValue')) + '</strong></div>' +
      '</div>' +
    '</section>' +
  '</div>';
}

export function renderAllChannelsOverview({ overview = null, agents = [], busy = false, officialMode = false } = {}) {
  const brands = Array.isArray(overview?.brands) ? overview.brands : [];
  if (!brands.length) return renderWelcomeHero({ officialMode, agents });
  const totals = overview?.totals ?? {};
  const availableAi = agents.filter((a) => a.connection === 'ON').length;
  const fmtOrNd = (v) => Number.isFinite(v) ? formatNumber(v) : t('common.nd');

  const kpis = '<div class="exec-kpis">' +
    '<article class="exec-kpi"><span class="exec-icon">' + icon('posts') + '</span><div><span>' + esc(t('overview.totalChannels')) + '</span><strong>' + formatNumber(brands.length) + '</strong><small>' + esc(t('overview.activeAccounts')) + ': ' + formatNumber(totals.totalAccounts ?? 0) + '</small></div></article>' +
    '<article class="exec-kpi"><span class="exec-icon">' + icon('followers') + '</span><div><span>' + esc(t('overview.totalFollowers')) + '</span><strong>' + esc(fmtOrNd(totals.followers)) + '</strong><small>' + esc(t('common.noData')) + '</small></div></article>' +
    '<article class="exec-kpi"><span class="exec-icon">' + icon('views') + '</span><div><span>' + esc(t('overview.totalViews')) + '</span><strong>' + esc(fmtOrNd(totals.views)) + '</strong><small>' + esc(t('overview.totalPosts')) + ': ' + esc(fmtOrNd(totals.posts)) + '</small></div></article>' +
    '<article class="exec-kpi"><span class="exec-icon">' + icon('batch') + '</span><div><span>' + esc(t('overview.aiMotor')) + '</span><strong>' + availableAi + '/4</strong><small>' + esc(t('overview.scheduledPosts')) + ': ' + formatNumber(overview?.scheduledCount ?? 0) + '</small></div></article>' +
  '</div>';

  const brandCards = '<div class="overview-grid">' + brands.map((b) => {
    const avatar = typeof b.avatarProxyUrl === 'string' && /^\/api\/v1\/local\//.test(b.avatarProxyUrl)
      ? '<span class="chan-avatar chan-avatar--photo"><img data-profile-image src="' + esc(b.avatarProxyUrl) + '" alt=""></span>'
      : '<span class="chan-avatar">' + esc((b.name || '?').slice(0, 1).toUpperCase()) + '</span>';
    const logos = (b.accounts ?? []).filter((a) => a.isSelectedDestination).map((a) => platformLogo(a.platform, a.name)).join('');
    return '<article class="overview-brand-card" data-overview-brand="' + esc(b.id) + '">' +
      '<div class="overview-brand-head">' +
        '<div class="overview-brand-id">' + avatar + '<div><strong>' + esc(b.name) + '</strong><small class="hint">' + esc(t('overview.channelCardMeta', { connected: b.totals?.connectedPlatforms ?? 0, total: b.totals?.totalPlatforms ?? 0, timezone: b.timezone || 'America/Lima' })) + '</small></div></div>' +
        badge(b.totals?.connectedPlatforms ? t('dashboard.connectedBadge') : t('common.off'), b.totals?.connectedPlatforms ? 'ok' : 'neutral') +
      '</div>' +
      '<div class="row">' + (logos || '<span class="hint">' + esc(t('channels.noLinkedNets')) + '</span>') + '</div>' +
      '<div class="brand-stats-grid">' +
        '<div><small>' + esc(t('overview.totalFollowers')) + '</small><strong>' + esc(fmtOrNd(b.totals?.followers)) + '</strong></div>' +
        '<div><small>' + esc(t('overview.totalPosts')) + '</small><strong>' + esc(fmtOrNd(b.totals?.posts)) + '</strong></div>' +
        '<div><small>' + esc(t('overview.totalViews')) + '</small><strong>' + esc(fmtOrNd(b.totals?.views)) + '</strong></div>' +
      '</div>' +
      '<div class="row">' + button(t('overview.openChannel'), { accion: 'chan:' + b.id, variante: 'primary' }) + '</div>' +
    '</article>';
  }).join('') + '</div>';

  return '<div class="exec-dashboard" data-all-channels-overview="true">' +
    '<section class="exec-hero">' +
      '<div class="exec-intro">' +
        '<span class="exec-eyebrow">' + esc(t('overview.eyebrow')) + '</span>' +
        '<h1>' + esc(t('overview.title')) + '</h1>' +
        '<p>' + esc(t('overview.subtitle', { count: brands.length })) + ' ' + esc(t('overview.isolationNote')) + '</p>' +
        '<div class="row">' +
          button(t('overview.addChannel'), { accion: 'go:canales', variante: 'primary' }) +
          button(t('dashboard.refreshData'), { accion: 'brand-overview-refresh', disabled: busy }) +
        '</div>' +
      '</div>' +
    '</section>' +
    kpis +
    brandCards +
  '</div>';
}

export function renderBrainAnalysisCard(analysis, { job = null, busy = false, error = '', timeZone = 'America/Lima', now = Date.now() } = {}) {
  if (error) {
    return card(t('brain.cardTitle'), `<div class="conn-error-box" role="alert"><strong>${esc(t('brain.errorTitle'))}</strong> ${esc(error)}</div>`, {
      acciones: button(busy ? t('common.analyzing') : t('dashboard.analyzeBrain'), { accion: 'brain-analyze', variante: 'primary', disabled: busy }),
      clase: 'exec-panel'
    });
  }

  const activeJob = job && ['running', 'awaiting_muse', 'cancelled', 'paused', 'paused_gemini_required'].includes(job.status) ? job : null;
  if (activeJob && !analysis) {
    const pct = Number(activeJob.progress?.percent ?? 0);
    const stageOrder = ['gemini', 'muse', 'gpt', 'claude'];
    const stageLabels = { gemini: 'Gemini', muse: 'Muse AI (MCP)', gpt: 'GPT', claude: 'Claude' };
    const stageBadgeMap = {
      pending: { tone: 'neutral', text: t('common.pending') },
      running: { tone: 'info', text: t('brain.executing') },
      awaiting_muse: { tone: 'warn', text: t('brain.awaitingMuse') },
      done: { tone: 'ok', text: t('brain.done') },
      failed: { tone: 'bad', text: t('brain.failed') },
      skipped: { tone: 'neutral', text: t('brain.skipped') }
    };
    const stageRows = stageOrder.map((st) => {
      const s = activeJob.stages?.[st] || { status: 'pending' };
      const stInfo = stageBadgeMap[s.status] || { tone: 'neutral', text: s.status || t('common.pending') };
      const elapsedStr = s.status === 'running' && s.startedAt ? ` · ${t('common.elapsed')}: ${formatElapsed(s.startedAt, now)}` : '';
      const execNote = s.executedBy
        ? ` · ${String(s.executedBy).toUpperCase()}${s.substituted ? ` ${t('brain.substitution')}` : ''}${Number.isFinite(s.durationMs) ? ` · ${s.durationMs} ms` : ''}`
        : elapsedStr;
      return `<div class="exec-list-row"><div><strong>${esc(stageLabels[st])}</strong><small>${esc(s.label || st)}${esc(execNote)}</small></div>${badge(stInfo.text, stInfo.tone)}</div>`;
    }).join('');
    const cfNote = activeJob.status === 'awaiting_muse'
      ? `<div class="muse-web-restriction" data-brain-awaiting-muse="true">${esc(t('brain.cfNote'))}</div>`
      : activeJob.status === 'paused_gemini_required'
        ? `<div class="conn-error-box" role="alert" data-brain-gemini-required="true"><strong>${esc(t('brain.geminiRequiredTitle'))}</strong> ${esc(activeJob.message || '')}</div>`
        : '';
    const jobElapsed = activeJob.startedAt && (activeJob.status === 'running' || activeJob.status === 'awaiting_muse')
      ? ` · ${t('common.elapsed')}: ${formatElapsed(activeJob.startedAt, now)}`
      : '';
    let controls = '';
    if (activeJob.status === 'awaiting_muse') {
      controls += button(t('brain.fallbackMuse'), { accion: 'brain-fallback-muse:' + activeJob.jobId, disabled: busy });
    }
    if (activeJob.status === 'paused_gemini_required') {
      controls += button(t('brain.retryWithGemini'), { accion: 'brain-resume:' + activeJob.jobId, variante: 'primary', disabled: busy });
      controls += button(t('brain.continueContingency'), { accion: 'brain-contingency:' + activeJob.jobId, disabled: busy });
    } else if (activeJob.status === 'paused') {
      controls += button(t('brain.resumeJob'), { accion: 'brain-resume:' + activeJob.jobId, variante: 'primary', disabled: busy });
    }
    if (activeJob.status !== 'cancelled') {
      controls += button(t('common.cancel'), { accion: 'brain-cancel:' + activeJob.jobId, disabled: busy });
    } else {
      controls += button(t('dashboard.analyzeBrain'), { accion: 'brain-analyze', variante: 'primary', disabled: busy });
    }
    const liveBody = `<div class="row between"><small>${esc(t('brain.isolatedChannel'))} <strong>${esc(activeJob.brandName || activeJob.channelId)}</strong> · ${esc(activeJob.message || '')}${esc(jobElapsed)}</small>${badge(`${pct}%`, activeJob.status === 'awaiting_muse' || activeJob.status === 'paused_gemini_required' ? 'warn' : 'info')}</div>` +
      `<progress value="${pct}" max="100" aria-label="${esc(t('brain.cardTitle'))}"></progress>` +
      cfNote +
      `<div class="exec-list" data-brain-live-stages="true">${stageRows}</div>`;
    return card(`${t('brain.cardTitle')} · ${activeJob.brandName || activeJob.channelId}`, liveBody, {
      acciones: controls,
      clase: 'exec-panel'
    });
  }

  if (!analysis) {
    return card(t('brain.continuousTitle'), `<p class="hint">${esc(t('brain.continuousHint'))}</p>`, {
      acciones: button(busy ? t('common.analyzing') : t('dashboard.analyzeBrain'), { accion: 'brain-analyze', variante: 'primary', disabled: busy }),
      clase: 'exec-panel'
    });
  }

  const d = analysis.dimensions || {};
  const originTag = (o) => o === 'real_metric'
    ? badge(t('brain.realMetric'), 'ok')
    : o === 'disconnected_account'
      ? badge(t('brain.disconnectedAccount'), 'warn')
      : o === 'public_signal'
        ? badge(t('brain.publicSignal'), 'info')
        : o === 'estimate'
          ? badge(t('brain.estimate'), 'warn')
          : o === 'recommendation'
            ? badge(t('brain.aiRecommendation'), 'info')
            : badge(t('common.nd'), 'neutral');

  const retText = Number.isFinite(d.retention?.avgViewDurationSec)
    ? `${d.retention.avgViewDurationSec}s${Number.isFinite(d.retention.estimatedMinutesWatched) ? ` (${d.retention.estimatedMinutesWatched} min)` : ''}`
    : (d.retention?.value ?? t('common.nd'));
  const intText = Number.isFinite(d.interactions?.referenceLikesTotal)
    ? `${d.interactions.referenceLikesTotal} likes · ${d.interactions.referenceCommentsTotal ?? 0} comments (${d.interactions.samples})`
    : (d.interactions?.value ?? t('common.nd'));

  const dims = [
    [t('brain.dimFollowers'), d.followers?.value ?? t('common.nd'), d.followers?.origin],
    [t('brain.dimViews'), d.views?.value ?? t('common.nd'), d.views?.origin],
    [t('brain.dimConfirmedPosts'), d.previousPublicationResults?.confirmedCount ?? 0, d.previousPublicationResults?.origin],
    [t('brain.dimBestHours'), d.bestHours?.windows?.length ? d.bestHours.windows.map((w) => w.hour).join(', ') : t('common.nd'), d.bestHours?.origin],
    [t('brain.dimTopFormats'), d.topFormats?.formats?.length ? d.topFormats.formats.map((f) => `${f.format} (${f.count})`).join(', ') : t('common.nd'), d.topFormats?.origin],
    [t('brain.dimTrends'), d.competitors?.channels?.length ? d.competitors.channels.slice(0, 4).join(', ') : (d.platformTrends?.error ? `${t('common.nd')} (${d.platformTrends.error})` : t('common.nd')), d.competitors?.origin],
    [t('brain.dimLanguage'), d.language?.value ?? t('common.nd'), d.language?.origin],
    [t('brain.dimCountry'), d.countryAndAudience?.value ?? t('common.nd'), d.countryAndAudience?.origin],
    [t('brain.dimRetention'), retText, d.retention?.origin],
    [t('brain.dimInteractions'), intText, d.interactions?.origin]
  ];
  const rowsHtml = dims.map(([label, val, orig]) =>
    `<div class="exec-list-row"><div><strong>${esc(label)}</strong><small>${esc(String(val))}</small></div>${originTag(orig)}</div>`
  ).join('');

  const orch = analysis.orchestrator || {};
  const report = analysis.executionReport || {};
  const executed = Array.isArray(report.executedProviders) ? report.executedProviders : (Array.isArray(orch.executedProviders) ? orch.executedProviders : []);
  const availableAtStart = Array.isArray(report.availableAtStart) ? report.availableAtStart : (Array.isArray(orch.availableAtStart) ? orch.availableAtStart : []);
  const failedList = Array.isArray(report.failedProviders) ? report.failedProviders : [];
  const subs = Array.isArray(report.substitutions) ? report.substitutions : [];

  if (analysis.ok === false || orch.healthMode === 'paused_no_agents' || orch.healthMode === 'paused_gemini_required') {
    const isGemReq = orch.healthMode === 'paused_gemini_required' || analysis.code === 'GEMINI_COORDINATOR_REQUIRED';
    const failedHtml = failedList.length
      ? `<ul class="note-list">${failedList.map((f) => `<li>${badge(String(f.provider || '').toUpperCase(), 'bad')} <span>${esc(f.message || f.code || t('common.unavailable'))}</span></li>`).join('')}</ul>`
      : '';
    const pausedBody = `<div class="conn-error-box" role="alert" data-brain-paused="true"><strong>${esc(isGemReq ? t('brain.geminiRequiredTitle') : t('brain.pausedTitle'))}</strong> ${esc(analysis.message || t('brain.pausedDefault'))}</div>` +
      failedHtml +
      `<div class="exec-list" data-brain-analysis-dimensions="true">${rowsHtml}</div>` +
      `<p class="hint">${esc(t('brain.availableAtStart', { available: availableAtStart.length ? availableAtStart.map((x) => x.toUpperCase()).join(', ') : t('common.none'), executed: 0 }))}</p>`;
    const actions = isGemReq
      ? button(busy ? t('brain.resuming') : t('brain.retryWithGemini'), { accion: 'brain-analyze-force', variante: 'primary', disabled: busy }) +
        button(t('brain.continueContingency'), { accion: 'brain-analyze-contingency', disabled: busy })
      : button(busy ? t('brain.resuming') : t('brain.resumeJob'), { accion: 'brain-analyze', variante: 'primary', disabled: busy });
    return card(`${t('brain.cardTitle')} · ${analysis.brandName || analysis.channelId}`, pausedBody, {
      acciones: actions,
      clase: 'exec-panel'
    });
  }

  const modeBadge = orch.healthMode === 'full_collective'
    ? badge(t('brain.fullCollective'), 'ok')
    : orch.healthMode === 'resilient_partial'
      ? badge(t('brain.resilientPartial', { count: executed.length }), 'info')
      : badge(t('brain.degradedMode'), 'warn');
  const cacheBadge = analysis.reusedFromCache ? badge(t('brain.cacheReused'), 'neutral') : '';
  const coordLabel = orch.activeCoordinator
    ? `${String(orch.activeCoordinator).toUpperCase()}${orch.coordinatorSubstituted ? ` ${t('brain.substitution')}` : ''}`
    : t('common.nd');

  const summaryHtml = report.consolidatedDecision?.summary
    ? `<div class="muse-web-restriction" data-brain-consolidated="true"><strong>${esc(t('brain.consolidatedDecision', { by: String(report.consolidatedDecision.consolidatedBy || '').toUpperCase() }))}</strong> ${esc(report.consolidatedDecision.summary)}</div>`
    : '';
  const subsHtml = subs.length
    ? `<p class="hint" data-brain-substitutions="true"><strong>${esc(t('brain.substitutions'))}</strong> ${esc(subs.map((s) => `${String(s.preferred).toUpperCase()}→${String(s.executedBy).toUpperCase()}`).join(', '))}</p>`
    : '';
  const failedNoteHtml = failedList.length
    ? `<p class="hint"><strong>${esc(t('brain.failoverTitle'))}</strong> ${esc(failedList.map((f) => `${String(f.provider).toUpperCase()} (${f.code})`).join(', '))}</p>`
    : '';
  const recsHtml = (analysis.recommendations || []).map((r) =>
    `<li>${originTag(r.origin)} ${r.proposedBy ? badge(String(r.proposedBy).toUpperCase(), 'neutral') : ''} <span>${esc(r.text)}</span></li>`
  ).join('');
  const comparisonRows = Array.isArray(report.proposalComparison) ? report.proposalComparison : [];
  const comparisonHtml = comparisonRows.length
    ? `<details class="technical-details"><summary>${esc(t('brain.proposalComparison', { count: comparisonRows.length }))}</summary><div class="exec-list">${comparisonRows.map((p) => `<div class="exec-list-row"><div><strong>${esc(String(p.executedBy || '').toUpperCase())} · ${esc(p.roleLabel || p.stage)}${Number.isFinite(p.durationMs) ? ` · ${p.durationMs} ms` : ''}</strong><small>${esc(p.summary)}${p.evaluationOfPrevious ? ` · ${p.evaluationOfPrevious}` : ''}</small></div>${badge(p.substituted ? t('brain.substitutedRole') : t('brain.starterRole'), p.substituted ? 'warn' : 'ok')}</div>`).join('')}</div></details>`
    : '';

  const body = `<div class="row between"><small>${esc(t('brain.isolatedChannel'))} <strong>${esc(analysis.brandName || analysis.channelId)}</strong> · <strong>${esc(coordLabel)}</strong> · <strong>${esc(executed.map((x) => x.toUpperCase()).join(' → '))}</strong></small><div class="row">${modeBadge}${cacheBadge}${badge(t('brain.noCrossChannel'), 'ok')}</div></div>` +
    summaryHtml +
    subsHtml +
    failedNoteHtml +
    `<div class="exec-list" data-brain-analysis-dimensions="true">${rowsHtml}</div>` +
    (recsHtml ? `<ul class="note-list">${recsHtml}</ul>` : '') +
    comparisonHtml +
    `<p class="hint">${esc(t('brain.truthNote'))}</p>`;

  return card(`${t('brain.cardTitle')} · ${analysis.brandName || analysis.channelId}`, body, {
    acciones: button(busy ? t('common.analyzing') : t('dashboard.analyzeBrain'), { accion: 'brain-analyze', variante: 'primary', disabled: busy }) +
      button(t('brain.forceRefresh'), { accion: 'brain-analyze-force', disabled: busy }),
    clase: 'exec-panel'
  });
}

export function renderExecutiveDashboard({ brand, accounts = [], rows = [], batch = null, agents = [], paused = false, busy = false, loaded = true, notices = [], reservations = [], plannedCount = 0, now = Date.now(), brainAnalysis = null, brainJob = null, brainBusy = false, brainError = '', vaultHealth = null, officialMode = false, timeZone = 'America/Lima' } = {}) {
  if (!brand) {
    if (loaded) return renderWelcomeHero({ officialMode, agents });
    return '<div class="page-head"><div><h1>' + esc(t('dashboard.title')) + '</h1><p class="sub">' + esc(t('dashboard.subtitle')) + '</p></div></div>' + empty(t('dashboard.loadingChannel')) + button(t('common.viewChannels'), { accion: 'go:canales' });
  }
  const connected = accounts.filter((a) => a.power === 'ON').length;
  const available = agents.filter((a) => a.connection === 'ON').length;
  const photo = typeof brand.avatarProxyUrl === 'string' && /^\/api\/v1\/local\//.test(brand.avatarProxyUrl) ? '<img data-profile-image src="' + esc(brand.avatarProxyUrl) + '" alt="">' : '';
  const active = batch && !['completed', 'partial_completed', 'cancelled', 'failed'].includes(batch.status);
  const channelState = paused ? t('dashboard.paused') : connected === 4 ? t('dashboard.connected4') : connected ? t('dashboard.connectedPartial') : t('dashboard.noVerifiedConn');
  const vaultIncidents = Array.isArray(vaultHealth?.recoveryIncidents) ? vaultHealth.recoveryIncidents : [];
  const vaultBanner = vaultIncidents.length ? '<div class="conn-error-box" role="alert" data-vault-recovery-notice="true"><strong>' + esc(t('dashboard.vaultRecoveryTitle')) + '</strong> ' + esc(vaultIncidents[0].message || t('dashboard.vaultRecoveryFallback')) + '</div>' : '';

  const hero = '<section class="exec-hero"><div class="exec-intro"><span class="exec-eyebrow">' + esc(t('dashboard.eyebrow')) + '</span><h1>' + esc(t('dashboard.title')) + '</h1><p><strong>' + esc(brand.name) + '</strong> · ' + esc(t('dashboard.subtitle')) + '</p><div class="row">' + button(t('common.goToUpload'), { accion: 'go:carga', variante: 'primary', icon: 'upload' }) + button(t('common.goToSchedule'), { accion: 'go:calendario', icon: 'calendar' }) + button(brainBusy ? t('dashboard.analyzingChannel') : t('dashboard.analyzeBrain'), { accion: 'brain-analyze', disabled: brainBusy }) + '</div></div><div class="exec-scene" aria-hidden="true"><div class="exec-orbit exec-orbit--outer"></div><div class="exec-orbit exec-orbit--inner"></div><div class="exec-pedestal"></div><div class="exec-orb"><div class="exec-brand-mark">' + esc((brand.name || '?').slice(0, 1).toUpperCase()) + photo + '</div></div><span class="exec-satellite exec-satellite--left">' + icon('play') + '</span><span class="exec-satellite exec-satellite--right">' + icon('posts') + '</span></div><div class="exec-status"><div><small>' + esc(t('dashboard.channelStatus')) + '</small><strong>' + esc(channelState) + '</strong><span>' + esc(t('dashboard.destinationsCount', { count: connected })) + '</span></div><div><small>' + esc(t('dashboard.aiAvailable')) + '</small><strong>' + available + '/4</strong><span>' + esc(t('dashboard.aiAvailabilityHint')) + '</span></div></div></section>';

  const networks = '<div class="exec-net-grid">' + NETWORKS.map(([id, label]) => {
    const a = accounts.find((x) => x.platform === id);
    return '<article class="exec-net"><div class="row between"><span class="exec-net-title">' + platformLogo(id, label) + '<strong>' + label + '</strong></span>' + badge(!a ? t('dashboard.noDestination') : a.power === 'ON' ? t('dashboard.connectedBadge') : t('dashboard.reviewBadge'), a?.power === 'ON' ? 'ok' : 'neutral') + '</div><div class="exec-net-value">' + (Number.isFinite(a?.views) ? '<strong>' + num(a.views) + '</strong><small>' + esc(t('dashboard.accumulatedViews')) + '</small>' : Number.isFinite(a?.followers) ? '<strong>' + num(a.followers) + '</strong><small>' + esc(t('dashboard.followersLabel')) + '</small>' : '<small>' + esc(t('dashboard.noMetricsAvailable')) + '</small>') + '</div></article>';
  }).join('') + '</div>';

  const motor = '<div class="exec-list">' + agents.map((a) => {
    const p = a.progress, has = Number.isFinite(p?.total) && p.total > 0;
    return '<div class="exec-list-row"><span class="ai-logo ai-logo--' + esc(a.id) + '">' + (a.logo ?? '') + '</span><div><strong>' + esc(AGENTS[a.id] ?? a.id) + '</strong><small>' + esc(a.stage?.label ?? t('dashboard.noRunRecorded')) + '</small></div>' + (has ? '<span class="exec-agent-progress"><progress max="' + p.total + '" value="' + Math.max(0, Math.min(p.total, Number(p.completed) || 0)) + '" aria-label="' + esc(AGENTS[a.id] ?? a.id) + '"></progress><small>' + num(p.completed) + '/' + num(p.total) + '</small></span>' : badge(a.connection === 'ON' ? t('dashboard.readyBadge') : t('dashboard.unverifiedBadge'), a.connection === 'ON' ? 'ok' : 'neutral')) + '</div>';
  }).join('') + '</div>';

  const issues = [];
  if (connected < 4) issues.push([t('dashboard.incompleteConnsTitle'), t('dashboard.incompleteConnsBody'), t('nav.redes'), 'go:redes']);
  const lack = accounts.filter((a) => !Number.isFinite(a.views)).length;
  if (lack) issues.push([t('dashboard.dataCoverageTitle'), t('dashboard.dataCoverageBody', { count: lack }), t('common.goToStats'), 'go:estadisticas']);
  if (active) issues.push([t('dashboard.batchInProgressTitle'), batch.message || t('dashboard.batchInProgressBody'), t('common.goToSchedule'), 'go:calendario']);
  for (const n of notices.slice(0, 2)) issues.push([n.title || t('dashboard.editorialNoticeTitle'), n.message || t('dashboard.editorialNoticeBody'), t('common.goToAi'), 'go:ia']);
  if (!issues.length) issues.push([t('dashboard.nextStepTitle'), t('dashboard.nextStepBody'), t('common.goToUpload'), 'go:carga']);
  const alertHtml = '<div class="exec-alert-grid">' + issues.slice(0, 3).map(([title, body, label, action]) => '<article><strong>' + esc(title) + '</strong><p>' + esc(body) + '</p>' + button(label, { accion: action }) + '</article>').join('') + '</div>';

  const recent = rows.filter((r) => r.remote?.state === 'published_confirmed').slice(-3).reverse();
  const content = recent.length
    ? '<div class="exec-list">' + recent.map((r) => '<div class="exec-list-row"><span class="exec-mini">' + platformLogo(r.network) + '</span><div><strong>' + esc(r.title || r.label || 'Post') + '</strong><small>' + esc(t('dashboard.confirmedByPlatform')) + '</small></div>' + badge(t('dashboard.publishedBadge'), 'ok') + '</div>').join('') + '</div>'
    : batch?.pieces?.length
      ? '<p class="hint">' + esc(t('dashboard.lastBatchNote')) + '</p><div class="exec-list">' + batch.pieces.slice(0, 3).map((p) => '<div class="exec-list-row"><span class="exec-mini">' + icon('play') + '</span><div><strong>' + esc(p.label || 'Content') + '</strong><small>' + esc((p.networks ?? []).map((n) => NETWORKS.find((x) => x[0] === n)?.[1] ?? n).join(' · ')) + '</small></div>' + badge(p.status === 'done' ? t('dashboard.analysisReadyBadge') : t('dashboard.inPrepBadge'), p.status === 'done' ? 'ok' : 'neutral') + '</div>').join('') + '</div>'
      : empty(t('dashboard.noRecentContent'));

  return '<div class="exec-dashboard">' +
    vaultBanner +
    hero +
    '<div class="exec-kpis">' +
      kpi(t('dashboard.followersKpi'), 'followers', accounts) +
      kpi(t('dashboard.postsKpi'), 'posts', accounts) +
      kpi(t('dashboard.viewsKpi'), 'views', accounts) +
      '<article class="exec-kpi"><span class="exec-icon">' + icon('batch') + '</span><div><span>' + esc(t('dashboard.editorialBatch')) + '</span><strong>' + (active ? esc(t('dashboard.batchRunning')) : batch?.status === 'completed' ? esc(t('dashboard.batchReady')) : esc(t('dashboard.batchIdle'))) + '</strong><small>' + (batch ? esc(t('dashboard.batchProgress', { completed: num(batch.progress?.completedPieces), total: num(batch.progress?.totalPieces) })) : plannedCount ? esc(t('dashboard.proposedDestinations', { count: num(plannedCount) })) : esc(t('dashboard.noActiveProcessing'))) + '</small></div></article>' +
    '</div>' +
    '<div class="exec-mid">' +
      card(t('dashboard.upcomingPosts'), timeline(rows, reservations, now, timeZone), { acciones: button(t('common.viewSchedule'), { accion: 'go:calendario' }), clase: 'exec-panel' }) +
      card(t('dashboard.aiMotorCard'), motor, { acciones: button(t('common.goToAi'), { accion: 'go:ia' }), clase: 'exec-panel' }) +
      card(t('dashboard.networkPerformance'), networks, { acciones: button(t('common.goToStats'), { accion: 'go:estadisticas' }), clase: 'exec-panel' }) +
    '</div>' +
    renderBrainAnalysisCard(brainAnalysis, { job: brainJob, busy: brainBusy, error: brainError, timeZone, now }) +
    '<div class="exec-bottom">' +
      card(t('dashboard.alertsAndOpportunities'), alertHtml, { clase: 'exec-panel' }) +
      card(recent.length ? t('dashboard.confirmedPostsCard') : t('dashboard.lastBatchContentCard'), content, { acciones: button(t('common.goToSchedule'), { accion: 'go:calendario' }), clase: 'exec-panel' }) +
    '</div>' +
    '<div class="exec-footer"><span>' + esc(t('dashboard.footerDataNote')) + '</span>' + button(t('dashboard.refreshData'), { accion: 'brand-refresh:' + brand.id, disabled: busy }) + '</div>' +
  '</div>';
}
