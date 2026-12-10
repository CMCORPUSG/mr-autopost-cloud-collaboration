import { limaDate, validDate, zonedDateTimeToUtcMs, batchBlockers, buildSchedule, applyEdits, effectiveCopy, findConflicts, executionGate, EDITORIAL_FIELDS, classifyRows, CATEGORIES, hourPreference, PLATFORM_MIN_SCHEDULE_MINUTES, firstValidScheduleAt } from './autonomous-schedule.js';
import { t, setLanguage, getLanguage, normalizeLanguage, formatNumber, formatDate, getBcp47Locale, SUPPORTED_LANGUAGES } from './i18n/index.js';
import { officialDestinations, youtubeRequirement, platformRequirement, buildOfficialRows, runOfficialPublication, CONFIRMED, ASSISTED_STATES } from './official-handoff.js';
import { extractAudio } from './audio-extract.js';
import { buildIdentities } from './piece-identity.js';
import { sampleVideo, sampleImage } from './frame-sampler.js';
import { serializeDraft, saveDraft, loadDraft, deleteDraft, relinkDraft, restoreMaps } from './schedule-draft.js';
import { createLocalPreview, createImageUrlPool, createInlineVideoPreviews, previewKind } from './local-preview.js';
import { CHANNELS, SAMPLE_FILES, STATS, IA_ADAPTERS, IA_FLOW, EDITORIAL_DEMO, PATTERN_LAB, SOCIAL_OPTIMIZATION, CONTENT_IMPROVEMENTS, MULTIMODAL_SOURCES, EDITORIAL_MEMORY } from './data.js';
import { recognize, MAX_FILES, SRT_MAX_BYTES } from './recognizer.js';
import { organizeContent, changeContentSlot, contentNumber, fileKind, subtitleText, localEditorialDraft, assignTextFile, MAX_SLIDES } from './content-organizer.js';
import { validateSrt } from './srt.js';
import { relevantExceptions } from './publication-exceptions.js';
import { accountHelp, createAccountNotices } from './account-notices.js';
import { ESTADOS, buildPlan, schedule, summarize, processBlockers } from './simulator.js';
import { probeMp4, checkProfile, PROFILES } from './mp4probe.js';
import { digestFile, carouselDigest, planChunks } from './manifest.js';
import { sha256Text } from './sha256.js';
import { mensajeDe } from './errors-es.js';
import { submitSimulation, updatePause, loadChannels, loadCapabilities, loadPublications, beginTransfer, confirmChunk, runEditorialPilot, loadAiStatus, checkLocalAccount, localAiConnection, startYoutubeOAuth, getYoutubeOAuthStatus, channelProfiles, loadConnectionsOverview, loadScheduleContext, loadWorkflowReadiness, runConnectionAction, updateConnectionMonitor, clearResolvedAlerts, loadRealBrands, loadBrandsOverview, loadYoutubePlaylists, runBrandAction, setPublishingOwnerSecret, loadOwnerAuthStatus, setupOwnerApprovalKey, authorizeOwnerSession, changeOwnerApprovalKey, revokeOwnerSession, requestOwnerKeyRecovery, confirmOwnerKeyRecovery, loadPublishingAvailability, approveOfficialBatch, reconcileOfficialTransfer, scheduleOfficialCaptions, scheduleVerifiedOfficial, reconcileOfficialRemote, transferOfficialMedia, loadZernioStatus, runZernioAction, loadHybridPreflight, loadHybridJobs, reconcileHybridJobs, executeHybridItem, executeHybridStream, initHybridStream, uploadHybridStreamAsset, executeHybridStreamSession, confirmHybridAssisted, chatgptAccountAction, loadLocalAgentsStatus, runLocalAgentAction, runLocalAgentsConsensus, loadEditorialBatch, runEditorialBatchAction, retryMissingBatchPieces, recognizeMediaPiece, runLabPreflight, loadBrainChannelAnalysis, runBrainChannelAnalysis, runBrainAnalysisAction } from './integration-client.js';
import { renderMonitorBar, renderConnectionCard, renderZernioCard, renderAlertsPanel, renderToast, renderLedIndicator, startLiveCounters } from './connections-panel.js';
import { renderLocalAgentsSection, renderBackgroundBatchPanel, aiProviderLogo } from './local-agents-panel.js';
import { renderTestLabPanel, LAB_TEST_TYPES } from './test-lab-panel.js';
import { agentAuthUrl } from './agent-auth-links.js';
import { renderRealChannelsView } from './channels-panel.js';
import { selectedBrandAccounts } from './selected-brand-accounts.js';
import { renderOfficialAnalytics } from './official-analytics.js';
import { renderExecutiveDashboard, renderAllChannelsOverview, renderBrainAnalysisCard } from './executive-dashboard.js';
import { esc, badge, estadoBadge, card, kpi, button, toggle, table, empty, notice, progress, barChart, lineChart, donutChart, heatmap, platformBars, flowSteps, agentOrbit, stateRail, previewCard, platformLogo, platformRows, interactiveLineChart, periodSlice, previousSlice, sumBy, averageBy, formatDelta, deltaBadge, proposalMoveAllowed } from './components.js';

// Estado en memoria, por canal. En el estado solo hay nombre/tamaño/digest: jamás bytes. Las referencias File (sin leer)
// se guardan aparte en HANDLES solo hasta calcular la huella SHA-256 y luego se sueltan (Zero Storage).
const HANDLES = new Map();
// Solo referencias de imágenes autorizadas, por canal; nunca copias ni datos binarios persistentes.
const CAL_COVERS = new Map();
const calendarUrls = createImageUrlPool();
const inlineVideos = createInlineVideoPreviews();
const clearCalendarUrls = calendarUrls.clear;
window.addEventListener('pagehide', () => { inlineVideos.clear(); clearCalendarUrls(); });
const calendarThumb = (i, large = false) => {
  const file = !i.demo && CAL_COVERS.get(S.channelId)?.get(i.titulo);
  const cls = 'pub-thumb' + (large ? ' pub-thumb--lg' : '');
  if (!file) return '<span class="' + cls + ' pub-thumb--missing" aria-label="Sin portada disponible">' + (i.formato.includes('Carrusel') || i.formato.includes('Fotos') ? '▦' : '▶') + '<small>Sin portada</small></span>';
  const href = calendarUrls.get(file);
  if (!href) return '<span class="' + cls + ' pub-thumb--missing">Sin portada</span>';
  return '<span class="' + cls + ' pub-thumb--image"><img src="' + esc(href) + '" alt="Portada de ' + esc(i.titulo) + '" loading="lazy"></span>';
};
const settingsKey = 'mr-autopost-local-preferences-v1';
const allowedViews = ['month', 'week', 'day', 'kanban', 'list'];
const TIMEZONE_OPTIONS = Object.freeze([
  ['America/Lima', 'America/Lima (UTC-5)'],
  ['America/Mexico_City', 'America/Mexico_City'],
  ['America/Bogota', 'America/Bogota'],
  ['America/New_York', 'America/New_York'],
  ['Europe/Madrid', 'Europe/Madrid'],
  ['Asia/Ho_Chi_Minh', 'Asia/Ho_Chi_Minh'],
  ['UTC', 'UTC']
]);
const defaultPrefs = { calendarView: 'month', showDemo: true, language: 'es', timezone: 'America/Lima' };
function readPrefs() {
  try {
    const p = JSON.parse(localStorage.getItem(settingsKey) || '{}');
    return {
      calendarView: allowedViews.includes(p.calendarView) ? p.calendarView : 'month',
      showDemo: p.showDemo !== false,
      language: normalizeLanguage(p.language || 'es'),
      timezone: typeof p.timezone === 'string' && p.timezone.trim() ? p.timezone.trim() : 'America/Lima'
    };
  } catch { return { ...defaultPrefs }; }
}
const prefs = readPrefs();
setLanguage(prefs.language);
function activeTimezone() {
  const brand = brandState.brands.find((b) => b.id === S.channelId);
  return brand?.timezone || prefs.timezone || 'America/Lima';
}
function activeEditorialLanguage() {
  const brand = brandState.brands.find((b) => b.id === S.channelId);
  return brand?.editorialLanguage || getLanguage() || 'es';
}
function applyTopbarI18n() {
  const lang = getLanguage();
  document.documentElement.lang = lang;
  document.title = t('app.name');
  const skip = document.getElementById('skipLink'); if (skip) skip.textContent = t('app.skipToContent');
  const menuBtn = document.getElementById('menuBtn'); if (menuBtn) menuBtn.setAttribute('aria-label', t('app.openMenu'));
  const brandLink = document.getElementById('brandHomeLink'); if (brandLink) brandLink.setAttribute('aria-label', t('app.brandAria'));
  const chMenu = document.getElementById('channelMenu'); if (chMenu) chMenu.setAttribute('aria-label', t('app.selectChannel'));
  const chLbl = document.getElementById('channelSearchLabel'); if (chLbl) chLbl.textContent = t('app.searchChannel');
  const chSearch = document.getElementById('channelSearch'); if (chSearch) chSearch.placeholder = t('app.searchChannel');
  const langSwitch = document.getElementById('langSwitch');
  if (langSwitch) {
    langSwitch.setAttribute('aria-label', t('app.languageLabel'));
    langSwitch.querySelectorAll('[data-lang-choice]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.langChoice === lang)));
  }
  const themeSwitch = document.getElementById('themeSwitch');
  if (themeSwitch) {
    themeSwitch.setAttribute('aria-label', t('app.themeLabel'));
    const lEl = themeSwitch.querySelector('[data-i18n-theme="light"]'); if (lEl) lEl.textContent = t('app.themeLight');
    const dEl = themeSwitch.querySelector('[data-i18n-theme="dark"]'); if (dEl) dEl.textContent = t('app.themeDark');
    const aEl = themeSwitch.querySelector('[data-i18n-theme="auto"]'); if (aEl) aEl.textContent = t('app.themeAuto');
  }
  const navEl = document.getElementById('nav'); if (navEl) navEl.setAttribute('aria-label', t('app.mainNav'));
  const modePill = document.querySelector('.sim');
  if (modePill) {
    modePill.textContent = brandState.officialMode ? t('app.officialMode') : t('app.simMode');
    modePill.title = brandState.officialMode ? t('app.officialModeTitle') : t('app.simModeTitle');
  }
}
let settingsMessage = '';

const localPreview = createLocalPreview();
window.addEventListener('pagehide', localPreview.clear);
const S = {
  channelId: 'demo', byChan: new Map(), busy: false, hashing: null, transferring: false, apiError: null,
  server: { channels: new Map(), capabilities: null, publications: new Map(), ok: null }, // lo que dice el backend de simulación
  pausedAll: false, pausedChan: new Set(), ai: { gpt: false, claude: false, gemini: false, muse: false },
  channelMenuOpen: false, channelQuery: '',
  stats: { period: '30', metric: 'reproducciones', hidden: new Set(), query: '', platform: '', format: '', sort: 'vistas', customStart: 61, customEnd: 90 },
  calendar: { view: prefs.calendarView, offset: 0, query: '', network: '', format: '', selectedId: 'cal-1', message: '', proposal: new Map() },
  media: { carouselIndex: 0, lightbox: false },
  editorialPilot: { running: false, result: null, error: null },
  aiCenter: { selected: 'gpt', step: -1, playing: false, speed: 1 },
  patternLab: { selected: 'gancho' },
  contentImprovements: new Map(),
};
const cs = (id = S.channelId) => { let c = S.byChan.get(id); if (!c) S.byChan.set(id, (c = { rec: null, jobs: [], consent: false, inventory: [], organized: null, step: 0, drafts: null, draftBusy: false, draftError: '', approvedSteps: new Set(), platforms: new Map(), history: [] })); return c; };
const brandState = { officialMode: false, brands: [], overview: null, activeBrandId: null, busy: false, editingBrandId: null, creatingNew: false, loaded: false };
function toBrandChannel(b) {
  const destinations = selectedBrandAccounts(b);
  const cuentas = Object.fromEntries(destinations.map(a => [a.platform, { accountId: a.remoteId, oauthStatus: a.power === 'ON' ? 'connected' : 'missing', remoteId: a.remoteId, name: a.name }]));
  return {
    id: b.id,
    nombre: b.name,
    tema: `${b.totals?.connectedPlatforms ?? 0}/${b.totals?.totalPlatforms ?? 0} redes conectadas`,
    avatarProxyUrl: b.avatarProxyUrl ?? null,
    accounts: destinations,
    cuentas: Object.keys(cuentas).length ? cuentas : null,
    realBrand: true
  };
}
function activeChannelList() {
  if (brandState.officialMode) {
    return brandState.brands.map(toBrandChannel);
  }
  return CHANNELS;
}
const chan = () => {
  const list = activeChannelList();
  const found = list.find((c) => c.id === S.channelId) ?? list[0] ?? { id: S.channelId || 'demo', nombre: 'Sin marca configurada', tema: 'Conecta una cuenta real', cuentas: null, realBrand: brandState.officialMode };
  return found.realBrand ? found : withServerAccounts(found);
};
/** Cuentas de destino: las del backend (ID + estado OAuth) si responde; si no, las ficticias locales. El ID remoto solo existe en los datos locales. */
function withServerAccounts(ch) {
  const accounts = S.server.channels.get(ch.id)?.accounts;
  if (!accounts) return ch;
  const cuentas = Object.fromEntries(accounts.map((a) => [a.platform, { accountId: a.id, oauthStatus: a.oauthStatus, remoteId: ch.cuentas?.[a.platform]?.remoteId ?? '—' }]));
  return { ...ch, cuentas: accounts.length ? cuentas : null };
}
const paused = (id = S.channelId) => S.pausedAll || S.pausedChan.has(id) || S.server.channels.get(id)?.paused === true;
const F = { // Dynamic timezone & locale formatters so language/timezone switches apply immediately without reload
  full: { format: (d) => new Intl.DateTimeFormat(getBcp47Locale(), { timeZone: activeTimezone(), weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }).format(d) },
  key: { format: (d) => new Intl.DateTimeFormat('en-CA', { timeZone: activeTimezone(), year: 'numeric', month: '2-digit', day: '2-digit' }).format(d) },
  label: { format: (d) => new Intl.DateTimeFormat(getBcp47Locale(), { timeZone: activeTimezone(), weekday: 'short', day: '2-digit', month: 'short' }).format(d) },
  hm: { format: (d) => new Intl.DateTimeFormat(getBcp47Locale(), { timeZone: activeTimezone(), hour: '2-digit', minute: '2-digit' }).format(d) },
  h23: { format: (d) => new Intl.DateTimeFormat('en-GB', { timeZone: activeTimezone(), hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d) },
};
const DEST = { fb_reel: 'Facebook Reel', ig_reel: 'Instagram Reel', fb_fotos: 'Facebook Fotos', ig_carrusel: 'Instagram Carrusel' };
const warnings = () => {
  const { rec, jobs } = cs(), w = [];
  if (rec) for (const i of rec.issues) w.push({ nivel: i.nivel, texto: i.mensaje });
  if (S.apiError) w.push({ nivel: 'error', texto: S.apiError });
  for(const n of accountNotices.list(S.channelId))w.push({nivel:'error',texto:n.platform+' · '+n.text});
  if (S.server.ok === false) w.push({ nivel: 'aviso', texto: 'No hay API de simulación en este servidor: se puede reconocer la carpeta, pero no simular el plan.' });
  for (const j of jobs) {
    if (j.state === 'action_required') w.push({ nivel: 'aviso', texto: `${DEST[j.target]} (${j.file}): ${j.nota ?? 'requiere acción manual'}` });
    if (j.ventana && !j.ventana.ok) w.push({ nivel: 'error', texto: `${DEST[j.target]} (${j.file}): ${j.ventana.motivo}` });
  }
  if (paused()) w.push({ nivel: 'aviso', texto: 'Las publicaciones están en pausa.' });
  return w;
};

const ROUTES = [
  ['dashboard', 'nav.dashboard'], ['canales', 'nav.canales'], ['carga', 'nav.carga'], ['reconocimiento', 'nav.reconocimiento'],
  ['vista-previa', 'nav.vista-previa'], ['calendario', 'nav.calendario'], ['transferencias', 'nav.transferencias'], ['historial', 'nav.historial'],
  ['estadisticas', 'nav.estadisticas'], ['redes', 'nav.redes'], ['ia', 'nav.ia'], ['solicitudes', 'nav.solicitudes'], ['pausa', 'nav.pausa'], ['laboratorio', 'nav.laboratorio'], ['configuracion', 'nav.configuracion'],
];

const ICONS = {
  dashboard: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 13h6V4H4v9Zm0 7h6v-5H4v5Zm10 0h6v-9h-6v9Zm0-16v5h6V4h-6Z"/></svg>',
  canales: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5h6v6H5V5Zm8 0h6v6h-6V5ZM5 13h6v6H5v-6Zm8 0h6v6h-6v-6Z"/></svg>',
  carga: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v10m0-10L8 7m4-4 4 4M5 15v4h14v-4"/></svg>',
  reconocimiento: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5h14v14H5zM8 9h8M8 13h5"/></svg>',
  'vista-previa': '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h10v14H7zM10 9l5 3-5 3V9Z"/></svg>',
  calendario: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 6h14v13H5zM5 10h14M8 4v4m8-4v4"/></svg>',
  transferencias: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h13m-4-4 4 4-4 4M20 16H7m4-4-4 4 4 4"/></svg>',
  historial: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12a7 7 0 1 1 2 5M5 12V6m0 6h6M12 8v5l3 2"/></svg>',
  estadisticas: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 20V10m7 10V4m7 16v-8"/></svg>',
  redes: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="6" cy="12" r="3"/><circle cx="18" cy="6" r="3"/><circle cx="18" cy="18" r="3"/><path d="m9 10 6-2m-6 6 6 2"/></svg>',
  ia: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 3v3m0 12v3M3 12h3m12 0h3M6 6l2 2m8 8 2 2m0-12-2 2M8 16l-2 2"/></svg>',
  solicitudes: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4h12v16l-3-2-3 2-3-2-3 2V4Z"/></svg>',
  configuracion: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M12 3v3m0 12v3M3 12h3m12 0h3M6 6l2 2m8 8 2 2M6 18l2-2m8-8 2-2"/></svg>',
  laboratorio: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 3h6m-4 0v5l-5 9a2 2 0 0 0 1.7 3h8.6A2 2 0 0 0 18 17l-5-9V3"/></svg>',
  pausa: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14m8-14v14"/></svg>',
};
const pageHead = (title, sub, actions = '') => `<div class="page-head"><div><h1>${esc(title)}</h1><p class="sub">${sub}</p></div>${actions}</div>`;


const PLATFORM_SERIES = [
  { key: 'facebook', label: 'Facebook' }, { key: 'instagram', label: 'Instagram' },
  { key: 'tiktok', label: 'TikTok' }, { key: 'youtube', label: 'YouTube' },
];
const METRICS = {
  reproducciones: { label: 'Reproducciones', keys: ['facebook', 'instagram', 'tiktok', 'youtube'], unit: 'reproducciones' },
  alcance: { label: 'Alcance', keys: ['alcance'], unit: 'personas' },
  impresiones: { label: 'Impresiones', keys: ['impresiones'], unit: 'impresiones' },
  interacciones: { label: 'Interacciones', keys: ['interacciones'], unit: 'interacciones' },
  seguidores: { label: 'Seguidores nuevos', keys: ['seguidores'], unit: 'seguidores' },
  retencion: { label: 'Retención media', keys: ['retencion'], unit: '%' },
};
const metricRows = () => periodSlice(STATS.daily, S.stats.period, { start: S.stats.customStart, end: S.stats.customEnd });
const metricPrev = () => previousSlice(STATS.daily, S.stats.period, { start: S.stats.customStart, end: S.stats.customEnd });
const metricTotal = (rows, metric = S.stats.metric) => METRICS[metric].keys.reduce((a, k) => a + sumBy(rows, k), 0);
const metricSeries = () => METRICS[S.stats.metric].keys.map((k) => ({ key: k, label: PLATFORM_SERIES.find((p) => p.key === k)?.label ?? METRICS[S.stats.metric].label }));
const periodButtons = () => `<label class="compact-filter">Periodo<select id="statsPeriod">${[['today','Hoy'],['7','7 días'],['30','30 días'],['90','90 días'],['custom','Personalizado']].map(([v,l])=>`<option value="${v}" ${S.stats.period===v?'selected':''}>${l}</option>`).join('')}</select></label>${S.stats.period === 'custom' ? `<div class="row custom-period"><label>Desde día <input type="number" id="statsStart" min="1" max="90" value="${S.stats.customStart}"></label><label>Hasta día <input type="number" id="statsEnd" min="1" max="90" value="${S.stats.customEnd}"></label></div>` : ''}`;
const editorialItems = () => {
  const jobs = cs().jobs.filter((j) => j.when).map((j, i) => ({ id: 'job-' + i, titulo: j.file, canal: chan().nombre, red: DEST[j.target]?.split(' ')[0] ?? 'Red', formato: DEST[j.target] ?? j.target, hora: F.hm.format(j.when), fecha: j.when, duracion: '—', subtitulos: 'Revisar', aprobacion: 'Simulación', state: j.state, demo: false }));
  const demo = EDITORIAL_DEMO.map((d) => ({ ...d, fecha: new Date(Date.now() + d.offsetDays * 86400000), demo: true, proposal: S.calendar.proposal.get(d.id) ?? d.state }));
  return jobs;
};
const filteredEditorial = () => editorialItems().filter((i) => (!S.calendar.network || i.red === S.calendar.network) && (!S.calendar.format || i.formato === S.calendar.format) && (!S.calendar.query || `${i.titulo} ${i.canal} ${i.red} ${i.formato}`.toLowerCase().includes(S.calendar.query.toLowerCase())));
const KANBAN = [['prepared', 'Preparado'], ['awaiting_transfer', 'Pendiente de transferencia'], ['transferred', 'Transferido'], ['remote_scheduled', 'Programado remotamente'], ['publication_pending', 'Publicación pendiente'], ['published_confirmed', 'Publicado'], ['action_required', 'Requiere acción'], ['blocked', 'Bloqueado o error']];
const itemCard = (i) => `<article class="pub-card ${S.calendar.selectedId === i.id ? 'is-selected' : ''}" draggable="${i.demo ? 'true' : 'false'}" data-drag-id="${esc(i.id)}"><button type="button" class="pub-card__main" data-action="cal-select:${esc(i.id)}">${calendarThumb(i)}<span><strong>${esc(i.titulo)}</strong><small>${esc(i.red)} · ${esc(i.formato)} · ${esc(F.hm.format(i.fecha))}</small><small>${esc(i.subtitulos)} · ${esc(i.aprobacion)}</small></span></button>${estadoBadge(i.demo ? i.proposal : i.state, ESTADOS[i.demo ? i.proposal : i.state])}${i.demo ? `<div class="row mini-actions"><button type="button" data-action="cal-move:${esc(i.id)}:prepared">Preparado</button><button type="button" data-action="cal-move:${esc(i.id)}:awaiting_transfer">Pendiente</button><button type="button" data-action="cal-move:${esc(i.id)}:action_required">Acción</button><button type="button" data-action="cal-move:${esc(i.id)}:remote_scheduled">Programar</button></div>` : ''}</article>`;
const localChannels={rows:new Map(),ready:false,open:null,busy:false,error:'',seq:0};
const profileFor=id=>localChannels.rows.get(id);
const configuredChannel=c=>Boolean(profileFor(c.id)?.profile||profileFor(c.id)?.connections?.length);
const channelStatus = (c) => paused(c.id) ? 'Pausado' : configuredChannel(c)?'Perfil local · publicación simulada':c.id === 'demo' ? 'Activo · simulación' : 'Reservado';
function applyLocalProfiles(data){
 localChannels.rows=new Map((data.profiles??[]).map(x=>[x.id,x]));localChannels.ready=true;
 for(const c of CHANNELS){const p=profileFor(c.id)?.profile;if(p){c.nombre=p.name;c.tema=p.topic;}}
}
async function refreshLocalProfiles(){
 const seq=++localChannels.seq;
 try{const data=await channelProfiles({action:'status'});if(seq!==localChannels.seq)return;applyLocalProfiles(data);if(current()==='canales'&&!localChannels.open&&!localChannels.busy)render();else renderChannelPicker();}catch{}
}
async function saveLocalProfile(){
 if(localChannels.busy||!localChannels.open)return;
 const id=localChannels.open,name=document.getElementById('profileName')?.value,topic=document.getElementById('profileTopic')?.value;
 if(!name?.trim()||!topic?.trim()){const e=document.getElementById('profileError');if(e)e.textContent='Completa el nombre y la temática.';return;}
 localChannels.busy=true;const btn=document.getElementById('profileSave');if(btn)btn.disabled=true;
 try{localChannels.seq++;applyLocalProfiles(await channelProfiles({action:'save',channelId:id,name,topic}));localChannels.open=null;S.channelId=id;connPanel.seq++;connPanel.overview=null;render();}
 catch(e){const el=document.getElementById('profileError');if(el)el.textContent='No se guardó el perfil: '+(e.code??'ERROR');}
 finally{localChannels.busy=false;if(btn.isConnected)btn.disabled=false;}
}
function localProfileDialog(){
 const c=CHANNELS.find(x=>x.id===localChannels.open);if(!c)return '';
 const p=profileFor(c.id)?.profile;
 return '<dialog id="localProfileDialog" class="account-dialog"><h2>Configurar canal</h2><p class="hint">Nombre editorial del espacio local. Las credenciales conservan su identificador interno.</p><label for="profileName">Nombre del canal</label><input id="profileName" maxlength="100" value="'+esc(p?.name??'')+'" placeholder="Nombre de tu canal"><label for="profileTopic">Temática</label><input id="profileTopic" maxlength="200" value="'+esc(p?.topic??'')+'" placeholder="Temática del contenido"><p id="profileError" role="alert"></p><div class="row">'+button('Guardar canal',{id:'profileSave',accion:'profile-save',variante:'primary'})+button('Cancelar',{accion:'profile-close'})+'</div></dialog>';
}

const brainAnalysisState = { byChannel: new Map(), jobsByChannel: new Map(), busy: false, error: '', pollTimer: null, elapsedTimer: null };
function syncBrainPollTimer() {
  const ch = S.channelId;
  const job = brainAnalysisState.jobsByChannel.get(ch);
  const active = job && (job.status === 'running' || job.status === 'awaiting_muse');
  if (active && !brainAnalysisState.pollTimer) {
    brainAnalysisState.pollTimer = setInterval(() => { void refreshBrainChannelAnalysisUi(S.channelId); }, 3500);
  } else if (!active && brainAnalysisState.pollTimer) {
    clearInterval(brainAnalysisState.pollTimer);
    brainAnalysisState.pollTimer = null;
  }
  const anyLive = active || (editorialBatch.active && editorialBatch.active.status === 'running');
  if (anyLive && !brainAnalysisState.elapsedTimer) {
    brainAnalysisState.elapsedTimer = setInterval(() => {
      if (!document.hidden && (current() === 'dashboard' || current() === 'ia' || current() === 'calendario')) {
        const focused = main.contains(document.activeElement) && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? '');
        if (!focused) render({ background: true });
      }
    }, 1000);
  } else if (!anyLive && brainAnalysisState.elapsedTimer) {
    clearInterval(brainAnalysisState.elapsedTimer);
    brainAnalysisState.elapsedTimer = null;
  }
}
async function refreshBrainChannelAnalysisUi(channelId = S.channelId) {
  if (!channelId || channelId === '__all__') return;
  try {
    const res = await loadBrainChannelAnalysis({ channelId });
    if (res?.job) brainAnalysisState.jobsByChannel.set(channelId, res.job);
    if (res?.analysis) brainAnalysisState.byChannel.set(channelId, res.analysis);
    syncBrainPollTimer();
    if (current() === 'dashboard' || current() === 'ia') render();
  } catch {}
}
async function runBrainChannelAnalysisUi({ forceRefresh = false, allowDegradedWithoutGemini = false } = {}) {
  if (brainAnalysisState.busy) return;
  const ch = S.channelId;
  if (!ch || ch === '__all__') return;
  brainAnalysisState.busy = true;
  brainAnalysisState.error = '';
  render();
  try {
    const res = await runBrainChannelAnalysis({
      channelId: ch,
      includeYoutubeResearch: true,
      primaryLanguage: activeEditorialLanguage(),
      targetLanguage: activeEditorialLanguage(),
      operatorTimezone: activeTimezone(),
      forceRefresh,
      async: true,
      allowDegradedWithoutGemini
    });
    if (res?.job) brainAnalysisState.jobsByChannel.set(ch, res.job);
    if (res?.analysis) brainAnalysisState.byChannel.set(ch, res.analysis);
    else if (res?.job && res.job.status !== 'completed') brainAnalysisState.byChannel.delete(ch);
    syncBrainPollTimer();
  } catch (err) {
    brainAnalysisState.error = err?.message || err?.code || 'No se pudo completar el análisis del Cerebro IA.';
  } finally {
    brainAnalysisState.busy = false;
    render();
  }
}
async function runBrainJobControlUi(action, jobId, extra = {}) {
  if (brainAnalysisState.busy || !jobId) return;
  const ch = S.channelId;
  brainAnalysisState.busy = true;
  brainAnalysisState.error = '';
  render();
  try {
    const res = await runBrainAnalysisAction({ action, jobId, channelId: ch, ...extra });
    if (res?.job) brainAnalysisState.jobsByChannel.set(ch, res.job);
    if (res?.analysis) brainAnalysisState.byChannel.set(ch, res.analysis);
    syncBrainPollTimer();
  } catch (err) {
    brainAnalysisState.error = err?.message || err?.code || 'Error actualizando el análisis del Cerebro IA.';
  } finally {
    brainAnalysisState.busy = false;
    render();
  }
}

const ownerAuthState = {
  status: null,
  busy: false,
  message: '',
  showRecovery: false,
  recoveryPath: null,
  showUnlockModal: false
};

async function refreshOwnerAuthStatus() {
  try {
    ownerAuthState.status = await loadOwnerAuthStatus();
    if (['configuracion', 'calendario', 'laboratorio'].includes(current())) render({ background: true });
  } catch {}
}

const labState = {
  platform: 'youtube',
  pieceKey: '',
  testType: 'connection_diag',
  copyMode: 'existing',
  expressMode: true,
  title: '',
  description: '',
  scheduleMode: 'now',
  customDate: '',
  customTime: '12:00',
  visibility: 'private',
  audienceMadeForKids: false,
  containsSyntheticMedia: false,
  declarationsConfirmed: false,
  allowWithoutSrtForLab: false,
  preflight: null,
  recognition: null,
  busy: false,
  evidences: []
};

const V = {};
V.dashboard = () => {
 const agents=AI_PROVIDER_ORDER.map(id=>({id,connection:localAgents.status?.agents?.[id]?.status??null,stage:realAiStage(id),progress:realAiBatch()?.progress?.byAgent?.[id]??null,logo:aiProviderLogo(id,'dashboard-'+id)}));
 if (brandState.officialMode && S.channelId === '__all__') {
  return renderAllChannelsOverview({ overview: brandState.overview ?? { brands: brandState.brands, totals: {} }, agents, busy: brandState.busy, officialMode: true });
 }
 const brand=brandState.brands.find(b=>b.id===S.channelId);
 const schedule=cs().autoSchedule;
 const rows=schedule?applyEdits(schedule.rows,schedule.edits,schedule.date,activeTimezone()).map(r=>({...r,remote:schedule.remote.get(r.id)??null,title:schedule.edits.get(r.id)?.title||schedule.copies.get(r.id)?.title||r.label})):[];
 const batch=realAiBatch();
 return renderExecutiveDashboard({brand,accounts:selectedBrandAccounts(brand),rows,batch,agents,paused:paused(),busy:brandState.busy,loaded:brandState.loaded,notices:editorialBatch.notifications.filter(n=>n.channelId===S.channelId&&!n.read),reservations:schedule?.context?.reservations?.items??[],plannedCount:schedule?.rows?.length??0,brainAnalysis:brainAnalysisState.byChannel.get(S.channelId)??null,brainJob:brainAnalysisState.jobsByChannel.get(S.channelId)??null,brainBusy:brainAnalysisState.busy,brainError:brainAnalysisState.error,vaultHealth:localAgents.status?.vaultHealth??null,officialMode:brandState.officialMode,timeZone:activeTimezone()});
};
V.canales = () => {
  if (brandState.officialMode) {
    return `${pageHead(t('channels.title'), t('channels.subtitle'))}
    ${renderRealChannelsView({
      brands: brandState.brands,
      activeBrandId: S.channelId,
      officialMode: true,
      busy: brandState.busy,
      editingBrandId: brandState.editingBrandId,
      creatingNew: brandState.creatingNew,
      toast: connPanel.toast,
      jobsCountFor: (id) => cs(id).jobs.length
    })}`;
  }
 const configured=CHANNELS.filter(c=>configuredChannel(c)||c.id==='demo'),reserved=CHANNELS.filter(c=>!configured.includes(c));
 const accountRows=c=>(profileFor(c.id)?.connections??[]).map(n=>'<div class="channel-real-account">'+platformLogo(n.provider,n.provider)+'<div><strong>'+esc(n.provider)+'</strong><p>'+esc(n.accounts.map(a=>a.name+' · ID '+a.id).join(' / '))+'</p><small>'+esc(n.state)+' · lectura '+esc(n.read)+'</small></div></div>').join('');
 return `${pageHead('Canales','Configura tu espacio editorial y vincula cuentas oficiales desde Redes sociales. Las publicaciones continúan en simulación.')}
 <div class="channel-manager">${configured.map(c=>`<section class="card channel-feature"><div class="card__body"><div class="channel-top"><span class="channel-avatar channel-avatar--lg" aria-hidden="true">${esc(c.nombre.slice(0,1))}</span><div><h2 class="ctitle">${esc(c.nombre)}</h2><p class="sub tight">${esc(c.tema)}</p></div>${badge(channelStatus(c),'neutral')}</div>
 <div class="channel-account-list">${accountRows(c)||'<p class="hint">Sin cuentas oficiales detectadas en este espacio. Conecta o verifica tus cuentas.</p>'}</div>
 <div class="row">${button(c.id===S.channelId?'Canal activo':'Seleccionar canal',{accion:'chan:'+c.id,disabled:c.id===S.channelId})}${button('Editar canal',{accion:'profile-open:'+c.id,disabled:!localChannels.ready})}${button('Conectar redes',{accion:'profile-networks:'+c.id,variante:'primary'})}</div></div></section>`).join('')}
 ${card('Espacios disponibles',`<div class="reserved-list">${reserved.map(c=>`<div class="reserved-row"><span><strong>${esc(c.nombre)}</strong><small>Sin configurar</small></span>${button('Configurar canal',{accion:'profile-open:'+c.id,disabled:!localChannels.ready})}</div>`).join('')}</div>`)}
 ${!localChannels.ready?'<p class="hint">Inicia con PRUEBA_OFICIAL.bat para editar y guardar perfiles.</p>':''}</div>${localProfileDialog()}`;
};
const wizardSteps = () => [t('upload.stepVideos'), t('upload.stepCovers'), t('upload.stepCarousel'), t('upload.stepCarouselVideo'), t('upload.stepScriptsSrt'), t('upload.stepPublish')];
const NETWORKS=[['facebook','Facebook'],['instagram','Instagram'],['tiktok','TikTok'],['youtube','YouTube']];
function recordAt(slot){return cs().organized?.records.find(r=>r.slot===slot);}
function actualName(name){return HANDLES.get(hk(S.channelId,name))?.name??cs().organized?.records.find(r=>r.logical===name)?.original??name;}
function picture(r,cls='loaded-cover'){const href=calendarUrls.get(r?.file);return href?'<img class="'+cls+'" src="'+esc(href)+'" alt="'+esc(r.original)+'" loading="lazy">':'<span class="'+cls+' loaded-cover--empty">Sin imagen</span>';}
function assetAction(r,label='Previsualizar'){return r?.file?button(label,{accion:'asset-preview:'+r.index}):'';}
function assetLine(r,label,action){return '<div class="asset-line"><b>'+esc(label)+'</b><span>'+esc(r?.original??'Pendiente')+'</span>'+assetAction(r,action)+'</div>';}
function inlineVideo(v,cover=null){return v?.file?'<div class="inline-video-frame" data-inline-video="'+v.index+'"><span class="inline-video-placeholder">Preparando vista previa…</span></div>':'<div class="inline-video-frame"><span class="inline-video-placeholder">Sin archivo local</span></div>';}
function videoCards(items){return items.length?'<div class="video-review-grid">'+items.map(v=>'<article class="video-review-card"><div class="row between"><strong>'+esc(v.original)+'</strong><small>'+esc((v.file?.size??v.size??0)>0?((v.file?.size??v.size)/1048576).toFixed(1)+' MB':'')+'</small></div>'+inlineVideo(v)+'</article>').join('')+'</div>':empty('Selecciona tus videos MP4.');}
function coverBank(v){
  const o=cs().organized,selected=recordAt('cover:'+v.index);
  const bank=(o?.records??[]).filter(r=>r.kind==='image'&&!r.slot.startsWith('slide:')&&r.role!=='slide'&&(v.slot==='carousel-video'?(r.role==='carousel-cover'||r.index===selected?.index):r.role!=='carousel-cover'));
  return '<div class="cover-bank" data-cover-video="'+v.index+'"><div class="cover-current">'+picture(selected,'loaded-cover')+'<div><strong>'+esc(selected?.original??'Sin portada')+'</strong><small>'+(selected?'Portada actual':'Elige una portada')+'</small></div></div>'+(bank.length?button((selected?'Cambiar portada':'Elegir portada')+' · '+bank.length,{accion:'cover-open:'+v.index,disabled:S.busy||!!S.hashing}):'<p class="hint">Carga tus portadas arriba.</p>')+'</div>';
}
// El selector de portadas vive en un diálogo modal: una portada por fila, con confirmación explícita.
let coverDialogState=null;
function chooseCover(videoIndex,imageIndex){
  const c=cs(),o=c.organized,video=o?.records[videoIndex],image=o?.records[imageIndex];
  if(!S.busy&&!S.hashing&&video?.kind==='video'&&image?.kind==='image'&&!image.slot.startsWith('slide:')&&image.role!=='slide')ingest(changeContentSlot(c.inventory,o,imageIndex,'cover:'+videoIndex));
}
function openCoverDialog(videoIndex){
  const dialog=document.getElementById('coverDialog');if(!dialog)return;
  const o=cs().organized,v=o?.videos.find(x=>x.index===videoIndex)||(o?.carousel?.index===videoIndex?o.carousel:null);
  if(!o||!v)return;
  const selected=recordAt('cover:'+videoIndex);
  const bank=(o.records??[]).filter(r=>r.kind==='image'&&!r.slot.startsWith('slide:')&&r.role!=='slide'&&(v.slot==='carousel-video'?(r.role==='carousel-cover'||r.index===selected?.index):r.role!=='carousel-cover'));
  coverDialogState={video:videoIndex,pending:selected?.index??null};
  const rows=bank.map(r=>{
    const assigned=r.slot.startsWith('cover:')?o.videos.find(x=>'cover:'+x.index===r.slot):null;
    const chosen=r.index===selected?.index;
    const size=r.file?.size?((r.file.size)/1048576).toFixed(1)+' MB':'—';
    return '<div class="cover-row'+(chosen?' is-selected':'')+'" role="radio" aria-checked="'+chosen+'" tabindex="0" data-cover-row="'+r.index+'">'+picture(r,'cover-row-thumb')+'<div class="cover-row-info"><strong>'+esc(r.original)+'</strong><small><span data-cover-dimensions>Cargando dimensiones…</span> · '+esc(size)+'</small><small>'+esc(chosen?'Elegida para este video':assigned?'Asignada a '+assigned.original:'Libre')+'</small></div><span class="cover-row-check" aria-hidden="true">✓</span></div>';
  }).join('');
  dialog.innerHTML='<div class="cover-dialog-head"><h2>Elegir portada</h2><p class="hint">'+esc(v.original)+' · una portada por fila · confirma para aplicar</p></div><div class="cover-dialog-body"><div class="cover-rows" role="radiogroup" aria-label="Portadas disponibles">'+(rows||'<p class="hint">No hay portadas disponibles.</p>')+'</div><aside class="cover-live-preview" aria-label="Previsualización de portada"><div class="cover-live-image"></div><p class="hint" data-cover-live-caption>Enfoca o pasa el cursor por una portada.</p></aside></div><div class="row cover-dialog-foot">'+button('Confirmar portada',{variante:'primary',id:'coverConfirm',disabled:coverDialogState.pending==null})+button('Cancelar',{id:'coverCancel'})+'</div>';
  const selectRow=(idx)=>{coverDialogState.pending=idx;dialog.querySelectorAll('.cover-row').forEach(row=>{const on=Number(row.dataset.coverRow)===idx;row.classList.toggle('is-selected',on);row.setAttribute('aria-checked',String(on));});const confirmBtn=dialog.querySelector('#coverConfirm');if(confirmBtn)confirmBtn.disabled=false;};
  const showPreview=row=>{const img=row.querySelector('img');const host=dialog.querySelector('.cover-live-image');if(!img||!host)return;const preview=document.createElement('img');preview.src=img.src;preview.alt=row.querySelector('strong')?.textContent??'Portada';host.replaceChildren(preview);dialog.querySelector('[data-cover-live-caption]').textContent=preview.alt;};
  for(const row of dialog.querySelectorAll('.cover-row')){
    row.addEventListener('pointerenter',()=>showPreview(row));row.addEventListener('focus',()=>showPreview(row));
    row.addEventListener('click',()=>{showPreview(row);selectRow(Number(row.dataset.coverRow));});
    row.addEventListener('keydown',(e)=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();selectRow(Number(row.dataset.coverRow));}});
    const img=row.querySelector('img'),dimEl=row.querySelector('[data-cover-dimensions]');
    if(!img||!dimEl)continue;
    const probe=new Image();
    probe.onload=()=>{if(dimEl.isConnected)dimEl.textContent=probe.naturalWidth+' × '+probe.naturalHeight+' px';};
    probe.onerror=()=>{if(dimEl.isConnected)dimEl.textContent='Dimensiones N/D';};
    probe.src=img.src;
  }
  dialog.querySelector('#coverConfirm')?.addEventListener('click',()=>{const pending=coverDialogState?.pending;dialog.close();if(pending!=null)chooseCover(videoIndex,pending);});
  dialog.querySelector('#coverCancel')?.addEventListener('click',()=>dialog.close());
  dialog.onclick=(e)=>{if(e.target===dialog)dialog.close();};
  dialog.showModal();const initial=dialog.querySelector('.cover-row.is-selected')??dialog.querySelector('.cover-row');if(initial)showPreview(initial);
}
function coverReviewCard(v){return '<article class="organized-video cover-review-card" data-review-video="'+v.index+'"><strong>'+esc(v.original)+'</strong>'+inlineVideo(v,recordAt('cover:'+v.index))+coverBank(v)+'</article>';}
function textSlot(v,kind,label){
  const slot=kind+':'+v.index,r=recordAt(slot),isScript=kind==='script',o=cs().organized;
  const bank=(o?.records??[]).filter(x=>x.kind===(isScript?'text':'srt'));
  const id='text-file-'+kind+'-'+v.index;
  const disabled=S.busy||S.hashing?'disabled':'';
  return '<section class="text-slot"><div class="row"><strong>'+esc(label)+'</strong><span class="text-slot-state">'+(r?'✓ Cargado':isScript?'Opcional':'Pendiente')+'</span></div><small class="text-slot-name">'+esc(r?.original??'Sin archivo')+'</small><div class="row text-slot-controls"><label class="file-pick" for="'+id+'">'+(r?'Cambiar':'Cargar')+'</label><input class="sr" type="file" id="'+id+'" data-text-slot="'+slot+'" accept="'+(isScript?'.txt,.md':'.srt')+'" '+disabled+'>'+(bank.length?'<select aria-label="Elegir '+esc(label)+' para '+esc(v.original)+'" data-text-bank="'+slot+'" '+disabled+'><option value="">Elegir archivo</option>'+bank.map(x=>'<option value="'+x.index+'" '+(r?.index===x.index?'selected':'')+'>'+esc(x.original)+'</option>').join('')+'</select>':'')+'</div>'+(r?.file?'<details class="text-inline-details" data-inline-text="'+r.index+'"><summary>Ver texto</summary><pre class="local-text-preview">Cargando…</pre></details>':'')+'</section>';
}
function subtitleReviewCard(v){
  const cover=recordAt('cover:'+v.index);
  return '<article class="organized-video subtitle-review-card" data-review-video="'+v.index+'"><strong>'+esc(v.original)+'</strong>'+inlineVideo(v,cover)+'<div class="subtitle-cover">'+picture(cover)+'<span>'+esc(cover?.original??'Sin portada')+'</span></div>'+textSlot(v,'es','SRT español')+textSlot(v,'en','SRT inglés')+'<details class="optional-script"><summary>Guion opcional</summary>'+textSlot(v,'script','Teleprompter')+'</details></article>';
}
function bindTextCards(){
  for(const input of main.querySelectorAll('[data-text-slot]'))input.onchange=()=>{const c=cs(),file=input.files?.[0];if(!file||S.busy||S.hashing||!c.organized)return;const next=assignTextFile(c.inventory,c.organized,file,input.dataset.textSlot);if(next!==c.inventory)ingest(next);};
  for(const select of main.querySelectorAll('[data-text-bank]'))select.onchange=()=>{const c=cs();if(S.busy||S.hashing||!c.organized||select.value==='')return;ingest(changeContentSlot(c.inventory,c.organized,Number(select.value),select.dataset.textBank));};
  for(const details of main.querySelectorAll('[data-inline-text]'))details.addEventListener('toggle',async()=>{if(!details.open)return;const r=cs().organized?.records[Number(details.dataset.inlineText)],pre=details.querySelector('pre');if(!r?.file||!pre)return;if(r.file.size>200*1024){pre.textContent='Archivo demasiado grande para vista rápida.';return;}try{const value=await r.file.text();if(details.isConnected)pre.textContent=value;}catch{pre.textContent='No se pudo leer el archivo.';}});
}
function pieceCard(v){if(v.slot==='carousel-video')return coverReviewCard(v);const cover=recordAt('cover:'+v.index),es=recordAt('es:'+v.index),en=recordAt('en:'+v.index),script=recordAt('script:'+v.index);return '<article class="organized-video"><div class="row between"><strong>'+esc(v.slot==='carousel-video'?'Video del carrusel':contentNumber(v.original)===null?v.original:'Video '+contentNumber(v.original))+'</strong>'+badge(cover?'Portada asociada':'Sin portada',cover?'ok':'warn')+'</div>'+inlineVideo(v,cover)+'<div class="organized-video-main">'+picture(cover)+'<div class="asset-rows">'+assetLine({...v,file:null},'Video MP4','Reproducir')+assetLine(cover,'Portada','Ver portada')+assetLine(script,'Guion opcional','Leer guion')+assetLine(es,'SRT ES','Leer ES')+assetLine(en,'SRT EN','Leer EN')+'</div></div></article>';}
function slotLabel(slot,o){if(slot==='none')return 'Sin asignar';if(slot==='video')return 'Video individual';if(slot==='carousel-video')return 'Video del carrusel';const [role,target]=slot.split(':');if(role==='slide')return 'Carrusel · imagen '+String(target).padStart(2,'0');if(role==='script'&&target==='slides')return 'Guion del carrusel';const v=o.videos.find(x=>String(x.index)===target);return (role==='cover'?'Portada de ':role==='es'?'SRT ES de ':role==='en'?'SRT EN de ':'Guion de ')+(v?.original??target);}
function assignmentItem(r,o){let opts=['none'];if(r.kind==='image')opts.push(...o.videos.map(v=>'cover:'+v.index),...Array.from({length:Math.min(MAX_SLIDES,Math.max(10,slideSlots(o)+1))},(_,i)=>'slide:'+(i+1)));else if(r.kind==='video')opts=['video','carousel-video'];else if(r.kind==='srt')opts.push(...o.videos.filter(v=>v.slot==='video').flatMap(v=>['es:'+v.index,'en:'+v.index]));else if(r.kind==='text')opts.push(...o.videos.filter(v=>v.slot==='video').map(v=>'script:'+v.index),'script:slides');else return '<p>'+esc(r.original)+'</p>';if(!opts.includes(r.slot))opts.unshift(r.slot);return '<article class="inventory-item">'+(r.kind==='image'?picture(r,'inventory-thumb'):'')+'<div class="inventory-info"><strong>'+esc(r.original)+'</strong><small>'+esc(r.reason)+'</small><label>Asignación<select data-organizer-index="'+r.index+'" '+(S.busy||S.hashing?'disabled':'')+'>'+opts.map(x=>'<option value="'+esc(x)+'" '+(x===r.slot?'selected':'')+'>'+esc(slotLabel(x,o))+'</option>').join('')+'</select></label>'+assetAction(r)+'</div></article>';}
function inventoryPanel(filter=()=>true){const o=cs().organized,list=o?.records.filter(filter)??[];return list.length?'<div class="inventory-grid">'+list.map(r=>assignmentItem(r,o)).join('')+'</div>':empty('Todavía no hay archivos de este tipo.');}
function slideSlots(o=cs().organized){return Math.max(0,...(o?.records??[]).filter(r=>r.slot.startsWith('slide:')).map(r=>Number(r.slot.split(':')[1])));}
function editableSlides(){
  const c=cs(),selected=c.slideSelected??null,busy=S.busy||!!S.hashing;
  const count=c.organized?.records.filter(r=>r.slot.startsWith('slide:')).length??0;
  const extra=c.organized?.records.filter(r=>r.kind==='image'&&r.role==='slide'&&r.slot==='none').length??0;
  return '<p class="hint">'+count+' imágenes · Arrastra una imagen a otra posición, o toca dos posiciones para intercambiarlas.</p><div class="organized-slides slide-sort-grid">'+Array.from({length:slideSlots(c.organized)},(_,i)=>{
    const pos=i+1,r=recordAt('slide:'+pos),label='Imagen '+String(pos).padStart(2,'0');
    return '<button type="button" class="organized-slide slide-sort-tile '+(selected===pos?'is-selected':'')+'" data-slide-position="'+pos+'" data-action="slide-select:'+pos+'" draggable="'+Boolean(r&&!busy)+'" aria-pressed="'+(selected===pos)+'" aria-label="'+esc(label+': '+(r?.original??'Vacía'))+'" '+(busy?'disabled':'')+'><span class="slide-sort-label">'+label+(r?' <span aria-hidden="true">⠿</span>':'')+'</span>'+picture(r,'slide-image')+'<small>'+esc(r?.original??'Sin imagen')+'</small></button>';
  }).join('')+'</div>'+(extra?'<p class="hint">'+extra+' imágenes sin asignar. Revisa la selección.</p>':'');
}
function swapSlides(from,to){
  const c=cs();if(S.busy||S.hashing||!Number.isInteger(from)||!Number.isInteger(to)||from<1||to<1||from>slideSlots(c.organized)||to>slideSlots(c.organized)||from===to)return;
  const source=recordAt('slide:'+from);if(!source||!c.organized)return;
  c.slideSelected=null;
  return ingest(changeContentSlot(c.inventory,c.organized,source.index,'slide:'+to));
}
function bindSlideSort(){
 const grid=main.querySelector('.slide-sort-grid');if(!grid)return;
 const tiles=[...grid.querySelectorAll('[data-slide-position]')], original=new Map(tiles.map(t=>[t,{src:t.querySelector('img')?.getAttribute('src'),name:t.querySelector('small')?.textContent}]));
 let source=null,target=null;
 const paint=(t,data)=>{const img=t.querySelector('img'),label=t.querySelector('small');if(img&&data.src)img.src=data.src;if(label)label.textContent=data.name??'';};
 const restore=()=>{for(const t of tiles){paint(t,original.get(t));t.classList.remove('is-drop-target','is-preview-swap');}};
 const reset=()=>{restore();source?.classList.remove('is-dragging');source=null;target=null;};
 grid.addEventListener('dragstart',e=>{const t=e.target.closest('[data-slide-position]');if(!t||!t.draggable||!e.dataTransfer){e.preventDefault();return;}source=t;e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',t.dataset.slidePosition);t.classList.add('is-dragging');});
 grid.addEventListener('dragover',e=>{const t=e.target.closest('[data-slide-position]');if(!source||!t)return;e.preventDefault();e.dataTransfer.dropEffect='move';if(t===target)return;restore();target=t;if(t===source)return;
  t.classList.add('is-drop-target');if(original.get(t)?.src&&original.get(source)?.src){paint(t,original.get(source));paint(source,original.get(t));t.classList.add('is-preview-swap');source.classList.add('is-preview-swap');}
 });
 grid.addEventListener('dragleave',e=>{if(source&&e.relatedTarget&&!grid.contains(e.relatedTarget)){restore();target=null;}});
 grid.addEventListener('drop',e=>{const t=e.target.closest('[data-slide-position]');if(!source||!t)return;e.preventDefault();const from=Number(source.dataset.slidePosition),to=Number(t.dataset.slidePosition);reset();swapSlides(from,to);});
 grid.addEventListener('dragend',reset);grid.querySelectorAll('img').forEach(img=>img.draggable=false);
}
function slideGrid(){const available=cs().organized?.records.filter(r=>r.slot.startsWith('slide:')&&r.file).length??0;return (available?'<div class="row gallery-controls">'+button('Previsualizar carrusel',{accion:'gallery-open',variante:'primary'})+'</div>':'')+'<div class="organized-slides">'+Array.from({length:slideSlots()},(_,i)=>{const r=recordAt('slide:'+(i+1));return '<article class="organized-slide"><strong>Imagen '+String(i+1).padStart(2,'0')+'</strong>'+picture(r,'slide-image')+'<small>'+esc(r?.original??'Pendiente')+'</small>'+assetAction(r,'Ver imagen')+'</article>';}).join('')+'</div>';}
function loadedContent(rec){const o=cs().organized;return '<h3>Videos individuales · '+(o?.videos.filter(v=>v.slot==='video').length??0)+'</h3><div class="organized-grid">'+(o?.videos.filter(v=>v.slot==='video').map(pieceCard).join('')||empty('Sin videos individuales.'))+'</div><h3>Carrusel · '+rec.images.length+' imágenes</h3>'+slideGrid()+'<h3>Video del carrusel</h3>'+(o?.carousel?pieceCard(o.carousel):'<p class="hint">Sin video del carrusel.</p>');}
function picker(id,label,accept,multiple=true){return '<label class="file-pick" for="'+id+'">'+esc(label)+'</label><input class="sr" type="file" id="'+id+'" accept="'+accept+'" '+(multiple?'multiple ':'')+(S.busy||S.hashing?'disabled':'')+'>';}
function previewHost(){return '<div id="assetPreviewHost" class="local-media-host" role="region" aria-label="Previsualización del archivo"><p class="hint">Selecciona un archivo para revisar.</p></div>';}
function showGallery(index){
  const items=(cs().organized?.records??[]).filter(r=>r.slot.startsWith('slide:')&&r.file).sort((a,b)=>Number(a.slot.split(':')[1])-Number(b.slot.split(':')[1]));
  const host=document.getElementById('assetPreviewHost');if(!host||!items.length)return;
  localPreview.clear();const at=Math.max(0,Math.min(items.length-1,index)),r=items[at],href=calendarUrls.get(r.file);
  host.innerHTML='<section class="gallery-review"><div class="row between"><strong>Imagen '+esc(r.slot.split(':')[1])+' · '+(at+1)+'/'+items.length+'</strong>'+button('Cerrar',{accion:'gallery-close'})+'</div>'+(href?'<img class="gallery-large" src="'+esc(href)+'" alt="'+esc(r.original)+'">':'<p>Imagen no disponible.</p>')+'<div class="row center">'+button('Anterior',{accion:'gallery-step:'+String(at-1),disabled:at===0})+button('Siguiente',{accion:'gallery-step:'+String(at+1),disabled:at===items.length-1})+'</div><div class="gallery-strip">'+items.map((x,i)=>'<button type="button" data-action="gallery-step:'+i+'" aria-label="Imagen '+esc(x.slot.split(':')[1])+'" aria-pressed="'+(i===at)+'">'+picture(x,'gallery-small')+'</button>').join('')+'</div></section>';
  host.scrollIntoView({block:'nearest'});
}
function validationPanel(rec){if(!rec)return '';const errors=rec.issues.filter(i=>i.nivel==='error'),warn=rec.issues.filter(i=>i.nivel!=='error'),groups=new Map();for(const i of errors){const k=i.mensaje.includes(':')?i.mensaje.split(':')[0]:'Validación general';const list=groups.get(k)??[];list.push(i.mensaje);groups.set(k,list);}return '<details class="validation-compact"><summary>'+errors.length+' pendientes de validación · '+warn.length+' avisos</summary>'+[...groups].map(([n,list])=>'<strong>'+esc(n)+'</strong><ul>'+list.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul>').join('')+'<ul>'+warn.map(i=>'<li>'+esc(i.mensaje)+'</li>').join('')+'</ul></details>';}
function pieceLabel(v){return v.slot==='carousel-video'?'Video del carrusel':v.original;}
function networkOptions(key){return NETWORKS.filter(([id])=>workflowGate.data?.channelId===S.channelId&&workflowGate.data?.social?.some(s=>s.provider===id&&s.ready));}
function chosenNetworks(c,key){return c.platforms.get(String(key))??networkOptions(String(key)).map(([id])=>id);}
function networkChoices(key){const c=cs(),chosen=chosenNetworks(c,key);return '<div class="publication-networks" aria-label="Redes de destino">'+NETWORKS.map(([id,n])=>'<button type="button" class="network-pick" data-action="network-pick:'+esc(String(key))+':'+id+'" aria-label="'+esc(n)+'" title="'+esc(n+(networkOptions(key).some(([p])=>p===id)?'':' · '+(workflowGate.data?.social?.find(s=>s.provider===id)?.reason??'Verificación pendiente')+'; comprueba conexiones'))+'" aria-pressed="'+chosen.includes(id)+'" '+(c.draftBusy||S.hashing||S.busy||(!chosen.includes(id)&&!networkOptions(key).some(([p])=>p===id))?'disabled':'')+'>'+platformLogo(id,n)+'<span class="network-check" aria-hidden="true">'+(chosen.includes(id)?'✓':'')+'</span></button>').join('')+'</div>';}
function checklistItem(label,valid,optional=false){return '<li class="'+(valid?'check-ok':optional?'check-optional':'check-pending')+'"><span aria-hidden="true">'+(valid?'✓':optional?'—':'○')+'</span>'+esc(label)+(optional&&!valid?' (opcional)':'')+'</li>';}
function publicationChecklist(v){
  const rec=cs().rec, recognized=v.slot==='carousel-video'?rec?.carouselVideo:rec?.videos.find(x=>x.name===v.logical);
  const validSrt=lang=>!!recognized?.srt?.[lang]&&!rec?.issues.some(i=>i.nivel==='error'&&i.mensaje.startsWith(recognized.srt[lang].name+':'));
  const out=[checklistItem('Video',!!v.file),checklistItem('Portada',!!recordAt('cover:'+v.index)?.file,true)];
  if(v.slot!=='carousel-video')out.push(checklistItem('SRT español',!!recordAt('es:'+v.index)?.file&&validSrt('es'),true),checklistItem('SRT inglés',!!recordAt('en:'+v.index)?.file&&validSrt('en'),true),checklistItem('Guion',!!recordAt('script:'+v.index)?.file,true));
  return '<ul class="publication-checklist">'+out.join('')+'</ul>';
}
function draftDetails(key){const c=cs(),p=c.drafts?.find(x=>x.key===String(key)),chosen=chosenNetworks(c,key),drafts=p?.drafts.filter(d=>chosen.includes(d.network))??[];return c.draftBusy?'<p class="hint" role="status">Preparando…</p>':!chosen.length?'<p class="hint">Sin destinos</p>':drafts.length?'<details class="publication-drafts"><summary>Textos preparados · '+drafts.length+'/'+chosen.length+'</summary><div class="grid pilot-proposals">'+drafts.map(d=>'<article class="pilot-proposal">'+platformLogo(d.network)+'<h4>Título / gancho</h4>'+(d.provider?'<p class="hint">IA: '+esc(d.provider)+' · revisar antes de aprobar</p>':'')+'<p>'+esc(d.title)+'</p><h4>Descripción</h4><p>'+esc(d.description)+'</p><p class="tags">'+esc(d.hashtags.join(' '))+'</p>'+button('Copiar',{accion:'copy-draft:'+key+':'+d.network})+'</article>').join('')+'</div></details>':'<p class="hint">'+(p?.musicOnly||key==='slides'?'Análisis visual pendiente':p?'Texto insuficiente':'Textos pendientes')+'</p>';}
// New publications use the selected channel's stored OAuth and the video ID returned
// by the official upload. The legacy manual test must not interrupt the editorial flow.
function captionControl(v){
 if(!chosenNetworks(cs(),String(v.index)).includes('youtube'))return '';
 const es=recordAt('es:'+v.index),en=recordAt('en:'+v.index);
 if(!es?.file||!en?.file)return '<p class="hint">YouTube: revisa los subtítulos ES/EN requeridos antes de programar.</p>';
 return '<p class="hint">YouTube: SRT español e inglés preparados. Se cargarán con la autorización guardada tras subir el video y se verificarán antes de programar.</p>';
}
function publicationCard(v){
  const c=cs(),cover=recordAt('cover:'+v.index),key=String(v.index),musicOnly=Boolean(c.musicOnly?.has(key));
  const musicToggle=v.slot==='video'?'<label class="muse-web-check"><input type="checkbox" data-action="piece-music-only:'+esc(key)+'" '+(musicOnly?'checked':'')+'> '+esc(t('schedule.musicOnlyFlag'))+'</label>':'';
  return '<article class="draft-piece publication-card" data-publication-key="'+key+'"><strong>'+esc(pieceLabel(v))+'</strong><div class="publication-media">'+picture(cover,'publication-cover')+inlineVideo(v,cover)+'</div>'+publicationChecklist(v)+musicToggle+networkChoices(key)+draftDetails(key)+captionControl(v)+'</article>';
}
function photoPublicationCard(){const n=cs().organized?.records.filter(r=>r.slot.startsWith('slide:')&&r.file).length??0;return '<article class="draft-piece publication-card" data-publication-key="slides"><strong>Carrusel · '+n+' imágenes</strong><div class="publication-photo-strip">'+Array.from({length:slideSlots()},(_,i)=>picture(recordAt('slide:'+(i+1)),'publication-slide')).join('')+'</div><ul class="publication-checklist">'+checklistItem(n+' imágenes cargadas',n>0)+(n!==10?checklistItem('Transferencia pendiente de validar',false):'')+'</ul>'+networkChoices('slides')+draftDetails('slides')+'</article>';}
function supportedSelection(c,job){
  const key=job.format==='photos'?'slides':String(c.organized?.videos.find(v=>v.logical===job.file)?.index??'');
  return chosenNetworks(c,key).includes(job.platform);
}
function editorialPanel(){const c=cs(),o=c.organized,items=o?.videos??[],slides=o?.records.filter(r=>r.slot.startsWith('slide:')).length??0,keys=[...items.map(v=>String(v.index)),...(slides?['slides']:[])];
  const pending=keys.reduce((n,key)=>n+chosenNetworks(c,key).filter(x=>!['facebook','instagram'].includes(x)).length,0);
  return card('Publicaciones','<p class="hint">Revisa los archivos y elige las redes de destino. Los textos y horarios se preparan automáticamente en Cronograma tras aprobar el lote.</p>'+button('Comprobar conexiones de las 4 redes',{accion:'gate-check',disabled:workflowGate.busy||S.busy||S.hashing})+(c.draftError?notice(esc(c.draftError),'warn'):'')+'<div class="publication-grid">'+items.filter(v=>v.slot==='video').map(publicationCard).join('')+(slides?photoPublicationCard():'')+(o?.carousel?publicationCard(o.carousel):'')+'</div>'+(pending?'<p class="hint">'+pending+' destinos TikTok/YouTube seleccionados: se comprobarán las capacidades antes de publicar.</p>':''));

}

V.carga=()=>{const c=cs(),r=c.rec,o=c.organized,step=c.step,steps=wizardSteps();const individual=o?.videos.filter(v=>v.slot==='video')??[];let content='';
if(step===0)content=picker('pickVideos',t('upload.stepVideos'),'.mp4,video/mp4')+videoCards(individual)+(o?.carousel?'<details class="technical-details"><summary>'+esc(t('upload.stepCarouselVideo'))+'</summary>'+videoCards([o.carousel])+inventoryPanel(x=>x.kind==='video')+'</details>':'');
if(step===1){const bank=(o?.records??[]).filter(x=>x.kind==='image'&&!x.slot.startsWith('slide:')&&x.role!=='slide'&&x.role!=='carousel-cover'),matched=individual.filter(v=>recordAt('cover:'+v.index)).length;content='<div class="row between cover-upload-bar">'+picker('pickCovers',t('upload.selectCover'),'.jpg,.jpeg,.png')+'<strong>'+matched+'/'+individual.length+' · '+bank.length+'</strong></div><div class="organized-grid cover-review-grid">'+individual.map(coverReviewCard).join('')+'</div>';}
if(step===2)content=picker('pickSlides',t('upload.stepCarousel'),'.jpg,.jpeg,.png')+editableSlides();
if(step===3)content=picker('pickCarouselVideo',t('upload.stepCarouselVideo'),'.mp4,video/mp4',false)+picker('pickCarouselCover',t('upload.selectCover'),'.jpg,.jpeg,.png',false)+(o?.carousel?'<div class="carousel-video-layout">'+coverReviewCard(o.carousel)+'</div>':empty(t('upload.noCarouselVideo')));
if(step===4)content='<div class="row subtitle-upload-bar">'+picker('pickSrts','.SRT','.srt')+picker('pickScripts','.TXT / .MD','.txt,.md')+'</div><div class="organized-grid subtitle-review-grid">'+individual.map(subtitleReviewCard).join('')+'</div>';
if(step===5)content=editorialPanel()+(r?validationPanel(r)+aprobacion(r):'');
return pageHead(t('upload.title'),t('upload.subtitle'))+card(t('upload.title'),'<div class="wizard-steps">'+steps.map((s,i)=>'<button type="button" data-action="wizard:'+i+'" class="wizard-step '+(i===step?'is-active':'')+'">'+(c.approvedSteps.has(i)?'✓ ':String(i+1)+'. ')+esc(s)+'</button>').join('')+'</div><details class="wizard-import"><summary>'+esc(t('upload.dropTitle'))+'</summary><div id="drop" class="drop"><label class="file-pick" for="folder">'+esc(t('upload.chooseFolder'))+'</label><input class="sr" type="file" id="folder" webkitdirectory multiple>'+picker('pickFiles',t('upload.chooseFiles'),'.mp4,.jpg,.jpeg,.png,.txt,.md,.srt')+'</div></details><h2>'+String(step+1)+'. '+esc(steps[step])+'</h2><p id="loadMsg" class="hint" role="status">'+esc(S.busy?t('common.analyzing'):t('upload.dropHint'))+'</p>'+(r?resumenRec(r):'') +content+'<div class="row wizard-nav">'+button('←',{accion:'wizard:'+Math.max(0,step-1),disabled:step===0||S.busy,icon:'left'})+button(t('upload.clearLoaded'),{accion:'clear-content',disabled:S.busy||!!S.hashing,icon:'x'})+(step<5?button('→',{accion:'wizard-next',variante:'primary',disabled:S.busy||!!S.hashing,icon:'right'}):'')+'</div>')+'<dialog class="cover-dialog" id="coverDialog" aria-label="'+esc(t('upload.coverDialogTitle'))+'"></dialog>';
};
// Aprobación y consentimiento explícitos + cuenta de destino por ID (el backend los exige: APPROVAL/CONSENT_REQUIRED, DESTINATION_MISMATCH).
const aprobacion = (rec) => {
 const c=cs(),pieces=schedulePieces(c),blockers=batchBlockers(rec,pieces);
 return '<p class="hint">Portadas y subtítulos opcionales no bloquean la preparación. Las incompatibilidades se revisan por destino.</p>'+
 (blockers.length?'<ul>'+blockers.map(x=>'<li>'+esc(x.mensaje)+'</li>').join('')+'</ul>':'')+
 '<p>'+toggle('consent','Apruebo los archivos y destinos seleccionados',c.consent,'consent')+'</p>'+
 button('APROBAR LOTE E IR A CRONOGRAMA',{accion:'schedule-start',variante:'primary',disabled:!!blockers.length||!c.consent||S.busy||!!S.hashing||c.draftBusy});
};
const resumenRec = (r) => `<div class="row">${badge(`${r.videos.length} videos`, 'info')}${badge(`${r.images.length} imágenes`, r.images.length ? 'ok' : 'warn')}${badge(r.carouselVideo ? 'MP4 carrusel' : 'sin MP4 carrusel', r.carouselVideo ? 'ok' : 'warn')}${badge(r.ok ? 'Listo para procesar' : 'Con errores', r.ok ? 'ok' : 'bad')}</div>`;
V.reconocimiento = () => {
  const r = cs().rec; if (!r) return `${pageHead(t('recognition.title'), t('recognition.subtitle'))}${empty(t('recognition.emptyPrompt'))}`;
  const rows = r.videos.map((v) => [
    esc(v.name),
    esc(v.durationSec ? `${v.durationSec}s` : t('common.nd')),
    esc(v.width && v.height ? `${v.width}x${v.height}` : t('common.nd')),
    `${v.cover ? badge('cover', 'ok') : badge('—', 'neutral')} ${v.srt?.es ? badge('ES', 'ok') : badge('ES', 'warn')} ${v.srt?.en ? badge('EN', 'ok') : badge('EN', 'warn')} ${v.srt?.vi ? badge('VI', 'ok') : ''}`,
    r.ok ? badge(t('recognition.statusGreen'), 'ok') : badge(t('recognition.statusYellow'), 'warn')
  ]);
  return `${pageHead(t('recognition.title'), t('recognition.subtitle'))}
  <p class="hint">${esc(t('recognition.priorityNote'))}</p>
  ${card(t('recognition.title'), rows.length ? table([t('recognition.tableFile'), t('recognition.tableDuration'), t('recognition.tableResolution'), t('recognition.tableSources'), t('recognition.tableStatus')], rows) : empty(t('common.noData')))}
  ${card(t('recognition.carouselStripTitle'), r.images.length ? `<div class="image-strip">${r.images.map((i) => `<span class="image-tile"><strong>${String(i.order).padStart(3, '0')}</strong><small>${esc(i.name)}</small></span>`).join('')}</div>` : empty(t('common.noData')))}
  ${card(t('recognition.issuesTitle'), r.issues.length ? table([t('recognition.tableStatus'), t('transfers.tableDetail')], r.issues.map((i) => [badge(i.nivel, i.nivel === 'error' ? 'bad' : 'warn'), esc(i.mensaje)])) : notice('OK', 'ok'))}
  ${r.unknown.length ? card('?', esc(r.unknown.join(', '))) : ''}`;
};
const localPreviewFiles = (r) => {
  const items = [...r.videos, ...(r.carouselVideo ? [r.carouselVideo] : [])];
  const unique = new Map();
  for (const f of [...items.flatMap(v => [v, v.cover].filter(Boolean)), ...r.images]) {
    if (previewKind(f.name)) unique.set(f.name, f);
  }
  return [...unique.values()];
};
const localPreviewCard = (r) => {
  const items = localPreviewFiles(r);
  const duplicate = r.issues.some(i => i.codigo === 'DUPLICADO');
  const available = !duplicate && items.some(f => HANDLES.has(hk(S.channelId, f.name)));
  const tiles = items.map((f) => `<span class="media-tile"><span aria-hidden="true">${previewKind(f.name) === 'video' ? '▶' : '▦'}</span><strong>${esc(f.name)}</strong><small>${HANDLES.has(hk(S.channelId, f.name)) ? 'Referencia local disponible' : 'Sin referencia local'}</small></span>`).join('');
  return card('Centro multimedia · vista local', available
    ? `<p class="hint">Selecciona un Reel, portada o lámina para verlo en este navegador. No se sube ni se guarda. Las referencias se liberan al procesar el lote.</p><div class="media-strip">${tiles}</div>
      <div class="row"><label for="localMediaSelect">Archivo</label><select id="localMediaSelect">${items.map((f,i) => `<option value="${i}" ${HANDLES.has(hk(S.channelId,f.name)) ? '' : 'disabled'}>${esc(f.name)}</option>`).join('')}</select>
      ${button('Ver archivo', {accion:'local-preview'})}${button('Cerrar vista', {accion:'local-preview-close'})}</div>
      <div id="localMediaHost" class="local-media-host" role="region" aria-label="Vista multimedia"><p class="hint">Elige un archivo para previsualizarlo en 9:16.</p></div>`
    : empty(duplicate ? 'Resuelve los nombres duplicados antes de previsualizar.' : 'Carga una carpeta real antes de procesarla para ver sus archivos. Los ejemplos no contienen multimedia.'), { clase: 'studio-card' });
};
V['vista-previa'] = () => {
  const r=cs().rec,batch=realAiBatch();
  const translateBar=batch&&['completed','partial_completed','completed_with_errors'].includes(batch.status)
   ? card(t('preview.translateResults'),'<div class="row">'+SUPPORTED_LANGUAGES.map(l=>button(t('preview.translateResults',{lang:l.label}),{accion:'schedule-translate:'+l.code,disabled:editorialBatch.busy})).join('')+'</div>')
   : '';
  return pageHead(t('preview.title'),t('preview.subtitle'))+(r?card(t('preview.inventoryTitle'),loadedContent(r)+inventoryPanel()+previewHost()+validationPanel(r))+translateBar+editorialPanel():empty(t('preview.emptyPrompt')));
};
V.calendario = () => {
  if(cs().autoSchedule)return renderAutoSchedule(cs());
  const draftBanner=draftCard(cs());
  const items = filteredEditorial();
  const selected = items.find((i) => i.id === S.calendar.selectedId) ?? items[0];
  const limaParts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date()).map((x) => [x.type, Number(x.value)]));
  const monthIndex = limaParts.year * 12 + (limaParts.month - 1) + S.calendar.offset;
  const year = Math.floor(monthIndex / 12), month = ((monthIndex % 12) + 12) % 12;
  const dateKey = (y, m, d) => `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const startOffset = (new Date(Date.UTC(year, month, 1)).getUTCDay() + 6) % 7, daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const cells = [];
  for (let i = 0; i < startOffset; i++) cells.push('<div class="cal-cell is-empty"></div>');
  for (let d = 1; d <= daysInMonth; d++) {
    const key = dateKey(year, month, d);
    const dayItems = items.filter((i) => F.key.format(i.fecha) === key);
    cells.push(`<div class="cal-cell"><b>${d}</b>${dayItems.map(itemCard).join('')}</div>`);
  }
  const todayUtc = Date.UTC(limaParts.year, limaParts.month - 1, limaParts.day);
  const weekStartUtc = todayUtc - ((new Date(todayUtc).getUTCDay() + 6) % 7) * 86400000 + S.calendar.offset * 7 * 86400000;
  const weekCells = Array.from({ length: 7 }, (_, i) => { const date = new Date(weekStartUtc + i * 86400000 + 12 * 3600000); const dayItems = items.filter((x) => F.key.format(x.fecha) === F.key.format(date)); return `<div class="cal-cell"><b>${esc(F.label.format(date))}</b>${dayItems.map(itemCard).join('') || '<small>Sin propuestas</small>'}</div>`; }).join('');
  const targetDate = new Date(todayUtc + S.calendar.offset * 86400000);
  const dayItems = items.filter((i) => F.key.format(i.fecha) === dateKey(targetDate.getUTCFullYear(), targetDate.getUTCMonth(), targetDate.getUTCDate()));
  const kanban = `<div class="kanban" aria-label="Tablero Kanban de propuestas">${KANBAN.map(([state, label]) => { const col = items.filter((i) => (i.demo ? i.proposal : i.state) === state); return `<section class="kanban-col" data-kanban-col="${state}"><header><strong>${label}</strong><span>${col.length}</span></header>${col.map(itemCard).join('') || '<p class="hint">Sin tarjetas</p>'}</section>`; }).join('')}</div>`;
  const list = items.length ? table(['Fecha', 'Contenido', 'Red', 'Formato', 'Estado', 'Aprobación'], items.map((i) => [esc(F.full.format(i.fecha)), esc(i.titulo), esc(i.red), esc(i.formato), estadoBadge(i.demo ? i.proposal : i.state, ESTADOS[i.demo ? i.proposal : i.state]), esc(i.aprobacion)])) : empty('Sin propuestas para los filtros actuales.');
  const body = S.calendar.view === 'kanban' ? kanban : S.calendar.view === 'week' ? `<div class="cal cal--week">${weekCells}</div>` : S.calendar.view === 'day' ? `<div class="cal cal--day">${dayItems.map(itemCard).join('') || empty('Sin propuestas para este día.')}</div>` : S.calendar.view === 'list' ? list : `<div class="cal cal--month">${cells.join('')}</div>`;
  return `${pageHead('Centro editorial', 'Calendario y Kanban en hora de Lima (America/Lima). Los estados oficiales requieren confirmación del proveedor.')}${draftBanner}
  <div class="editorial-tools"><div class="segmented" role="group" aria-label="Vista del calendario">${[['month', 'Mes'], ['week', 'Semana'], ['day', 'Día'], ['kanban', 'Kanban'], ['list', 'Lista']].map(([v, l]) => `<button type="button" data-action="cal-view:${v}" aria-pressed="${S.calendar.view === v}">${l}</button>`).join('')}</div><div class="row"><button type="button" data-action="cal-prev">Anterior</button><button type="button" data-action="cal-today">Hoy</button><button type="button" data-action="cal-next">Siguiente</button></div><label>Buscar <input type="search" id="calSearch" value="${esc(S.calendar.query)}" placeholder="Título, red o formato"></label><label>Red <select id="calNetwork"><option value="">Todas</option>${['Facebook', 'Instagram', 'TikTok', 'YouTube'].map((n) => `<option ${S.calendar.network === n ? 'selected' : ''}>${n}</option>`).join('')}</select></label><label>Formato <select id="calFormat"><option value="">Todos</option>${[...new Set(editorialItems().map((i) => i.formato))].map((n) => `<option ${S.calendar.format === n ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label></div>
  ${S.calendar.message ? notice(S.calendar.message, 'info') : ''}
  ${body}
  ${selected ? card('Detalle de publicación', `<div class="detail-grid">${calendarThumb(selected, true)}<div><h3>${esc(selected.titulo)}</h3><p>${esc(selected.canal)} · ${esc(selected.red)} · ${esc(selected.formato)}</p><p>${esc(F.full.format(selected.fecha))} · Duración ${esc(selected.duracion)} · Subtítulos ${esc(selected.subtitulos)} · Aprobación ${esc(selected.aprobacion)}</p>${estadoBadge(selected.demo ? selected.proposal : selected.state, ESTADOS[selected.demo ? selected.proposal : selected.state])} ${selected.demo ? badge('DEMO aislado', 'warn') : badge('Simulación', 'info')}</div></div>`) : ''}
  ${notice('Transferido, programado y publicado requieren evidencia oficial del proveedor.', 'warn')}`;
};
V.transferencias = () => {
 const s=cs().autoSchedule;
 const rows=s?editedRows(s).classified:[];
 const statusRows=rows.map(x=>{
  const remote=s.remote.get(x.id),confirmed=remote&&CONFIRMED.has(remote.state);
  const assisted=remote&&ASSISTED_STATES.has(remote.state);
  const label=remote?(confirmed?remote.state:assisted?remote.state:remote.state):t('common.pending');
  return [platformLogo(x.row.network),esc(x.row.label),badge(label,confirmed?'ok':assisted?'warn':'neutral'),esc(remote?.remoteId??'—'),esc(remote?.code??x.reason??t('common.pending'))];
 });
 return pageHead(t('transfers.title'),t('transfers.subtitle'))+
 '<div class="kpis">'+kpi(t('transfers.tablePiece'),rows.length,t('transfers.tableNetwork'))+kpi(t('common.confirm'),rows.filter(x=>CONFIRMED.has(s.remote.get(x.id)?.state)).length,t('transfers.tableState'))+kpi(t('common.pending'),rows.filter(x=>!CONFIRMED.has(s.remote.get(x.id)?.state)).length,t('transfers.tableDetail'))+'</div>'+
 card(t('transfers.title'), (s?.message?notice(esc(s.message),'info'):'')+(rows.length?table([t('transfers.tableNetwork'),t('transfers.tablePiece'),t('transfers.tableState'),t('transfers.tableRemoteId'),t('transfers.tableDetail')],statusRows,'table--transfers'):empty(t('transfers.emptyPrompt')))+'<div class="row">'+button(t('common.goToSchedule'),{accion:'go:calendario',variante:'primary'})+'</div>');
};
V.historial = () => {
  const pubs = S.server.publications.get(S.channelId) ?? [];
  const blocked = pubs.filter((p) => p.blockers?.length).length;
  return `${pageHead(t('history.title'), t('history.subtitle'))}
  <div class="kpis">${kpi(t('history.title'), pubs.length, t('common.noData'))}${kpi(t('recognition.issuesTitle'), blocked, t('common.pending'))}${kpi(t('transfers.tableRemoteId'), t('common.none'), t('common.unavailable'))}</div>
  ${card(t('history.title'), pubs.length ? table([t('transfers.tableNetwork'), t('transfers.tableState'), t('recognition.issuesTitle'), 'HMAC', t('transfers.tableDetail')], pubs.map((p) => [esc(DEST[p.target] ?? p.target), estadoBadge(p.state, ESTADOS[p.state]), p.blockers.length ? `<ul class="note-list">${p.blockers.map((b) => `<li>${esc(mensajeDe(b))}</li>`).join('')}</ul>` : '—', `<code>${esc(String(p.idempotencyKey).slice(0, 12))}…</code>`, esc(p.remoteAction === 'none' ? t('common.none') : p.remoteAction)]), 'table--history') : empty(t('history.emptyPrompt')))}`;
};
function realStatsView(title){
 const brand=brandState.brands.find(b=>b.id===S.channelId);
 if(!brand)return pageHead(title,t('analytics.subtitle'))+empty(t('analytics.noActiveBrand'));
 const destinations=selectedBrandAccounts(brand);
 const ambig=(brand.ambiguousPlatforms??[]).length?notice('Hay varias cuentas conectadas en '+brand.ambiguousPlatforms.join(', ')+'. Selecciona explícitamente el destino oficial en Canales.','warn'):'';
 return pageHead(title,esc(brand.name)+' · '+t('analytics.subtitle'))+ambig+renderOfficialAnalytics({accounts:destinations,stats:S.stats,brand,busy:brandState.busy,detail:title===t('nav.estadisticas'),timeZone:activeTimezone()});
}
V.estadisticas = () => realStatsView(t('nav.estadisticas'));
const accountChecks=new Map();
const accountNotices=createAccountNotices();
let accountCheckOpen=null,accountCheckBusy=false,accountCheckMessage='';
let googleAuthUrl='';
const connPanel={overview:null,busyProviders:new Set(),monitorBusy:false,toast:null,alertStatus:'all',alertProvider:'',seq:0};
function showConnToast(message,tone='ok'){connPanel.toast={message,tone};}
function connSnapshotFor(provider){
  const list=connPanel.overview?.connections??[];
  return list.find(c=>c.provider===provider)??{
    channelId:S.channelId,provider,displayName:provider,category:['gemini','gpt','claude','muse'].includes(provider)?'ai':'social',
    state:'NOT_CONFIGURED',power:'OFF',led:{color:'gray',animated:false,power:'OFF',label:'Cuenta no configurada'},
    capabilities:{},accounts:[],history:[],pendingExternalApproval:provider==='tiktok'||provider==='muse',
    pendingReason:provider==='tiktok'?'Verificación empresarial y auditoría oficial de TikTok pendientes.':provider==='muse'?'Condicionado a documentación oficial verificable de Muse AI.':null
  };
}
async function refreshRealBrands({ syncActive = false } = {}) {
  try {
    const [data, ov] = await Promise.all([
      loadRealBrands(),
      loadBrandsOverview().catch(() => null)
    ]);
    brandState.officialMode = data.officialMode === true;
    brandState.brands = Array.isArray(data.brands) ? data.brands : [];
    if (ov) brandState.overview = ov;
    brandState.activeBrandId = data.activeBrandId ?? brandState.brands[0]?.id ?? null;
    brandState.loaded = true;
    applyTopbarI18n();
    if (brandState.officialMode && brandState.brands.length) {
      const exists = S.channelId === '__all__' || brandState.brands.some(b => b.id === S.channelId);
      if (!exists || syncActive) {
        S.channelId = brandState.activeBrandId ?? brandState.brands[0].id; connPanel.seq++;connPanel.overview=null;workflowGate.data=null;void refreshWorkflowGate();
      }
    }
    render();
  } catch {}
}
async function executeBrandAction(payload, successMsg = null) {
  if (brandState.busy) return;
  brandState.busy = true; render();
  try {
    const res = await runBrandAction(payload);
    brandState.brands = Array.isArray(res.brands) ? res.brands : brandState.brands;
    brandState.activeBrandId = res.activeBrandId ?? brandState.activeBrandId;
    if (payload.action === 'create' && res.brand?.id) {
      S.channelId = res.brand.id;connPanel.seq++;connPanel.overview=null;workflowGate.data=null;void refreshWorkflowGate();
      brandState.creatingNew = false;
    }
    if (payload.action === 'update') brandState.editingBrandId = null;
    if (payload.action === 'delete' && !brandState.brands.some(b => b.id === S.channelId)) {
      S.channelId = brandState.brands[0]?.id ?? 'demo';connPanel.seq++;connPanel.overview=null;workflowGate.data=null;void refreshWorkflowGate();
    }
    if (successMsg) showConnToast(successMsg, 'ok');
    await refreshConnectionsPanel(S.channelId);void refreshWorkflowGate();
  } catch (e) {
    showConnToast(`Error en marca: ${e.code ?? 'ERROR'}`, 'error');
  } finally {
    brandState.busy = false; render();
  }
}
async function refreshConnectionsPanel(id=S.channelId){
  const mySeq=++connPanel.seq;
  try{
    const data=await loadConnectionsOverview(id);
    if(mySeq!==connPanel.seq||S.channelId!==id)return;
    const changed=JSON.stringify(connPanel.overview?.connections?.map(c=>[c.provider,c.state,c.lastSuccessAt,c.lastError,c.accountName,c.nextCheckAt]))!==JSON.stringify(data.connections?.map(c=>[c.provider,c.state,c.lastSuccessAt,c.lastError,c.accountName,c.nextCheckAt]));
    connPanel.overview=data;
    for(const c of data.connections??[]){
      if(c.category==='social'&&c.accounts?.length){
        accountChecks.set(id+':'+c.provider,{platform:c.provider,accounts:c.accounts,verified:c.state==='CONNECTED'||c.state==='EXPIRING',saved:c.saved,verifiedAt:c.lastSuccessAt,authMode:c.authMode});
      }
    }
    if(changed&&(current()==='redes'||current()==='ia'||current()==='dashboard')&&!accountCheckOpen&&!aiLocal.open)render({background:true});
  }catch{}
}
async function runConnPanelAction(provider,action,extra={}){
  if(connPanel.busyProviders.has(provider))return;
  const id=S.channelId,mySeq=++connPanel.seq;
  connPanel.busyProviders.add(provider);
  if(connPanel.overview?.connections){
    const idx=connPanel.overview.connections.findIndex(c=>c.provider===provider);
    if(idx>=0)connPanel.overview.connections[idx]={...connPanel.overview.connections[idx],state:'VERIFYING',power:'STANDBY',led:{color:'blue',animated:true,power:'STANDBY',label:'Verificando conexión'}};
  }
  render();
  try{
    const res=await runConnectionAction({action,channelId:id,provider,...extra});
    if(mySeq!==connPanel.seq||S.channelId!==id)return;
    if(action==='disconnect')showConnToast(`Credencial local de ${provider} eliminada (autorización remota intacta).`,'warn');
    else if(action==='revoke')showConnToast(`Autorización remota de ${provider} revocada y credencial eliminada.`,'warn');
    else if(res.connection?.state==='CONNECTED')showConnToast(`Conexión de ${res.connection.displayName} verificada correctamente.`,'ok');
    else if(res.connection?.state==='EXPIRING')showConnToast(`Conexión de ${res.connection.displayName} activa, pero el token está próximo a vencer.`,'warn');
    else if(res.connection?.state==='INSUFFICIENT_PERMISSIONS')showConnToast(`${res.connection.displayName}: permisos insuficientes detectados.`,'warn');
    else showConnToast(`${provider}: estado actualizado (${res.connection?.state??'OK'}).`,'info');
    await refreshConnectionsPanel(id);
  }catch(e){
    if(mySeq!==connPanel.seq||S.channelId!==id)return;
    showConnToast(`${provider}: ${e.code??'ERROR'} — ${accountHelp(e.code)}`,'error');
    accountNotices.record(id,provider,e.code??'UNKNOWN');
    await refreshConnectionsPanel(id);
  }finally{
    connPanel.busyProviders.delete(provider);
    if(S.channelId===id)render();
  }
}
async function changeMonitorInterval(minutes){
  if(connPanel.monitorBusy)return;
  const id=S.channelId;connPanel.monitorBusy=true;render();
  try{
    await updateConnectionMonitor({intervalMinutes:Number(minutes),channelId:id});
    showConnToast(Number(minutes)===0?'Monitoreo cambiado a verificación manual.':'Intervalo de monitoreo actualizado a cada '+minutes+' min.','ok');
    await refreshConnectionsPanel(id);
  }catch(e){showConnToast('No se pudo actualizar el monitoreo: '+(e.code??'ERROR'),'error');}
  finally{connPanel.monitorBusy=false;render();}
}
async function sweepConfiguredConnections(){
  if(connPanel.monitorBusy)return;
  const id=S.channelId;connPanel.monitorBusy=true;render();
  try{
    const res=await updateConnectionMonitor({sweepNow:true,channelId:id});
    showConnToast('Verificación completada ('+(res.sweep?.checkedCount??0)+' conexión(es) configurada(s) comprobadas).','ok');
    await refreshConnectionsPanel(id);
  }catch(e){showConnToast('No se pudo ejecutar la verificación: '+(e.code??'ERROR'),'error');}
  finally{connPanel.monitorBusy=false;render();}
}
async function clearConnAlerts(){
  try{
    if(!confirm('¿Limpiar todos los avisos de esta marca? No cambia el estado ni los permisos de las cuentas.'))return;
    const res=await clearResolvedAlerts({channelId:S.channelId,clearAll:true});
    showConnToast(res.removed+' aviso(s) eliminados. Los estados de conexión no cambian.','info');
    await refreshConnectionsPanel(S.channelId);
  }catch(e){showConnToast('No se pudieron limpiar las alertas: '+(e.code??'ERROR'),'error');}
  finally{render();}
}
let googleWatch=0;
function watchGoogleConnection(id,state){
 const seq=++googleWatch,deadline=Date.now()+600000;
 const active=()=>seq===googleWatch&&S.channelId===id&&accountCheckOpen==='youtube'&&current()==='redes';
 const poll=async()=>{if(!active())return;if(Date.now()>deadline){accountCheckMessage='Autorización no confirmada. Verifica el resultado de Google o vuelve a intentarlo.';render();return;}
  if(accountCheckBusy){setTimeout(poll,1500);return;}
  try{const result=await getYoutubeOAuthStatus({channelId:id,state});if(!active())return;
   if(result.status==='verified'){const data=await loadConnectionsOverview(id);if(!active())return;connPanel.overview=data;accountCheckOpen=null;googleAuthUrl='';showConnToast('YouTube: canal autorizado y lectura verificada.','ok');render();return;}
   if(result.status==='error'||result.status==='saved'){accountCheckMessage=result.status==='saved'?'Autorización guardada. No se confirmó la lectura; verifica la conexión.':'OAuth: '+result.code;render();return;}
  }catch(e){if(active()&&['DEMO_SESSION_REQUIRED','OAUTH_STATE_INVALID'].includes(e.code)){accountCheckMessage='OAuth: '+e.code;render();return;}}
  setTimeout(poll,2500);
 };setTimeout(poll,1500);
}
async function beginGoogleLogin(){
 if(accountCheckBusy)return;const id=S.channelId,clientId=document.getElementById('googleClientId')?.value?.trim(),field=document.getElementById('googleClientSecret'),clientSecret=field?.value?.trim();if((!clientId||!clientSecret)&&!(connPanel.overview?.connections?.some(c=>c.provider==='youtube'&&c.authMode==='oauth'&&c.saved)&&!clientId&&!clientSecret)){accountCheckMessage='Introduce ambos datos de tu aplicación Google, o deja ambos vacíos para reutilizar las credenciales OAuth guardadas.';render();return;}
 const popup=window.open('about:blank','_blank');if(popup)popup.opener=null;field.value='';accountCheckBusy=true;accountCheckMessage='Preparando autorización…';googleAuthUrl='';render();
 try{const result=await startYoutubeOAuth({channelId:id,clientId,clientSecret});const url=new URL(result.url);if(url.origin!=='https://accounts.google.com'||url.pathname!=='/o/oauth2/v2/auth')throw Error('OAUTH_URL_INVALID');googleAuthUrl=url.href;if(popup)popup.location.replace(url.href);accountCheckMessage='Autoriza Google en la ventana oficial. Se comprobará el resultado automáticamente.';watchGoogleConnection(id,url.searchParams.get('state'));}
 catch(e){popup?.close();accountCheckMessage='No se pudo iniciar OAuth: '+(e.code??'ERROR');accountNotices.record(id,'youtube',e.code??'UNKNOWN');}
 finally{accountCheckBusy=false;render();}
}
function localAccountForm(key){if(accountCheckOpen!==key)return '';const busy=accountCheckBusy||connPanel.busyProviders.has(key);return '<div class="local-account-form" data-conn-form="'+esc(key)+'"><p class="hint">Prueba oficial de lectura. Guarda el token cifrado si inicias con PRUEBA_OFICIAL.bat. No habilita publicación.</p>'+ (key==='youtube'?'<details><summary>Conectar con Google (OAuth oficial)</summary><p class="hint">En Google Cloud autoriza '+esc(location.origin+'/api/v1/local/oauth/youtube/callback')+' como URI de retorno del cliente web. Se solicitan lectura, publicación y estadísticas; la publicación sigue bloqueada hasta validar los requisitos oficiales. Si ya guardaste OAuth, deja ambos campos vacíos. Requiere PRUEBA_OFICIAL.bat.</p><label>Client ID<input id="googleClientId" autocomplete="off" data-lpignore="true" data-1p-ignore="true" placeholder="ID de cliente Google"></label><label>Client Secret<input id="googleClientSecret" type="password" autocomplete="new-password" data-lpignore="true" data-1p-ignore="true"></label>'+button('Iniciar sesión con Google',{accion:'google-oauth-start',variante:'primary',disabled:busy})+(googleAuthUrl?'<p><a href="'+esc(googleAuthUrl)+'" target="_blank" rel="noopener noreferrer">Abrir autorización</a></p>':'')+'</details><a href="https://developers.google.com/oauthplayground/" target="_blank" rel="noopener noreferrer">Alternativa: obtener token de Google</a>':'<a href="https://developers.facebook.com/tools/explorer/" target="_blank" rel="noopener noreferrer">Obtener token oficial de Meta</a>')+'<label>Token de acceso<input id="localAccountToken" class="token-field" type="password" autocomplete="new-password" data-lpignore="true" data-1p-ignore="true" spellcheck="false" placeholder="Pega tu Access Token"></label>'+(key==='youtube'?'':'<label>Versión Graph API<input id="localGraphVersion" value="v27.0" autocomplete="off"></label>')+'<label><input type="checkbox" id="rememberAccount" checked> Recordar token de forma cifrada</label><div class="row">'+button(busy?'Verificando…':'Verificar y guardar',{accion:'local-account-check:'+key,variante:'primary',disabled:busy})+button('Cerrar',{accion:'local-account-close',disabled:busy})+'</div>'+(accountCheckMessage?'<p role="status">'+esc(accountCheckMessage)+'</p>':'')+'</div>';}
async function verifyAccountUi(key){
  if(accountCheckBusy||connPanel.busyProviders.has(key))return;
  const field=document.getElementById('localAccountToken'),token=field?.value?.trim(),version=document.getElementById('localGraphVersion')?.value?.trim()||'v27.0';
  if(!token){accountCheckMessage=accountHelp('INVALID_ACCOUNT_INPUT');accountNotices.record(S.channelId,key,'INVALID_ACCOUNT_INPUT');render();return;}
  const checkedChannel=S.channelId,remember=document.getElementById('rememberAccount')?.checked===true;
  const mySeq=++connPanel.seq;
  accountCheckBusy=true;connPanel.busyProviders.add(key);accountCheckMessage='Verificando…';render();
  try{
    // Renew the existing Facebook binding instead of storing a parallel token under the brand ID.
    const hasFacebookBinding = key==='facebook' && brandState.brands.some(b=>b.id===checkedChannel && (b.accounts??[]).some(a=>a.platform==='facebook'));
    const res=await runConnectionAction({action:hasFacebookBinding?'replace':'connect',channelId:checkedChannel,provider:key,token,version,remember});
    if(mySeq!==connPanel.seq||S.channelId!==checkedChannel)return;
    const snap=res.connection;
    if(snap&&(snap.state==='CONNECTED'||snap.state==='EXPIRING')){
      if(field)field.value='';
      accountCheckOpen=null; // Auto-close form on success
      accountCheckMessage='';
      accountNotices.resolve(checkedChannel,key);
      showConnToast(snap.saved?`${snap.displayName} conectado y guardado cifrado (solo lectura).`:`${snap.displayName} verificado correctamente (solo lectura).`,'ok');
    }else{
      accountCheckMessage=snap?.lastError?.message??accountHelp('NO_ACCOUNTS');
      accountNotices.record(checkedChannel,key,snap?.lastError?.code??'NO_ACCOUNTS');
    }
    await refreshConnectionsPanel(checkedChannel);
    if (brandState.officialMode) await refreshRealBrands();
    void refreshWorkflowGate();
  }catch(e){
    if(mySeq!==connPanel.seq||S.channelId!==checkedChannel)return;
    accountNotices.record(checkedChannel,key,e.code??'UNKNOWN');
    accountCheckMessage=`${e.code??'ERROR'}: ${accountHelp(e.code)}`;
    showConnToast(`Error al conectar ${key}: ${e.code??'ERROR'}`,'error');
  }finally{
    accountCheckBusy=false;connPanel.busyProviders.delete(key);
    if(S.channelId===checkedChannel)render();
  }
}
const zernioState = { status: null, preflight: null, busy: false, message: '', tone: 'neutral' };
async function refreshZernioPanel(id = S.channelId) {
  try {
    zernioState.status = await loadZernioStatus();
    if (brandState.officialMode && id && id.startsWith('brand-')) {
      zernioState.preflight = await loadHybridPreflight(id);
    }
    if (current() === 'redes') render();
  } catch {}
}
async function handleZernioAction(action) {
  if (zernioState.busy) return;
  // Read the form before render() destroys its input elements.
  const field = action === 'connect' ? document.getElementById('zernioApiKey') : null;
  const apiKey = field?.value?.trim();
  const tempStorageConsent = document.getElementById('zernioTempConsent')?.checked === true;
  const brandId = S.channelId;
  if (action === 'connect' && !apiKey) {
    zernioState.message = 'Pega tu API Key oficial de Zernio.';
    zernioState.tone = 'warn';
    render(); return;
  }
  if (field) field.value = '';
  zernioState.busy = true;
  zernioState.message = action === 'connect' ? 'Validando la clave y consultando las cuentas de Zernio…' : 'Procesando solicitud de Zernio…';
  zernioState.tone = 'neutral';
  render();
  try {
    if (action === 'connect') {
      const res = await runZernioAction({ action: 'connect', apiKey, tempStorageConsent, brandId });
      zernioState.status = res.zernio;
      zernioState.message = `Zernio conectado (${(res.zernio?.accounts ?? []).length} cuentas detectadas · ZCR ${res.zernio?.zeroContentRetention?.active ? 'activo' : 'inactivo'}).`;
      zernioState.tone = res.zernio?.zeroContentRetention?.active && res.zernio?.tempStorageConsent ? 'ok' : 'warn';
      showConnToast(zernioState.message, zernioState.tone);
      await refreshRealBrands();
      await refreshConnectionsPanel(S.channelId);
      await refreshZernioPanel(S.channelId);
      void refreshWorkflowGate();
    } else if (action === 'refresh') {
      const res = await runZernioAction({ action: 'refresh', brandId: S.channelId });
      zernioState.status = res.zernio;
      await refreshRealBrands();
      await refreshConnectionsPanel(S.channelId);
      await refreshZernioPanel(S.channelId);
      void refreshWorkflowGate();
      zernioState.message = 'Estado de Zernio actualizado. Revisa el diagnóstico de cada red.';
      zernioState.tone = 'ok';
      showConnToast(zernioState.message, 'ok');
    } else if (action === 'disconnect') {
      if (!confirm('¿Eliminar la API Key local de Zernio?')) { zernioState.message = 'Operación cancelada.'; return; }
      const res = await runZernioAction({ action: 'disconnect' });
      zernioState.status = res.zernio;
      zernioState.preflight = null;
      await refreshRealBrands();
      await refreshConnectionsPanel(S.channelId);
      void refreshWorkflowGate();
      zernioState.message = 'API Key local de Zernio eliminada.';
      zernioState.tone = 'warn';
      showConnToast(zernioState.message, 'warn');
    }
  } catch (e) {
    zernioState.message = `Zernio: ${e.code ?? 'ERROR'}. No se confirmó la operación; revisa el código antes de repetir.`;
    zernioState.tone = 'warn';
    showConnToast(zernioState.message, 'error');
  } finally {
    zernioState.busy = false; render();
  }
}
async function refreshSavedAccounts(){
 await refreshConnectionsPanel(S.channelId);
 void refreshZernioPanel(S.channelId);
}
async function savedAccountAction(key,action){
 const mapped=action==='recheck'?'verify':action;
 return runConnPanelAction(key,mapped);
}
V.redes = () => {
  const platforms = [
    ['facebook', 'Facebook', 'Reels / Carousel'], ['instagram', 'Instagram', 'Reels / Carousel'],
    ['youtube', 'YouTube', 'Shorts / Video'], ['tiktok', 'TikTok', 'Video / Carousel'],
  ];
  const officialMode = connPanel.overview?.officialMode === true;
  return `${pageHead(t('social.title'), t('social.subtitle'))}
  ${renderToast(connPanel.toast)}
  ${renderMonitorBar({ monitor: connPanel.overview?.monitor, officialMode, busy: connPanel.monitorBusy })}
  <div class="grid platform-grid conn-social-stack">${platforms.map(([key, , formats]) => renderConnectionCard({
    snapshot: connSnapshotFor(key),
    formats,
    isBusy: accountCheckBusy || connPanel.busyProviders.has(key),
    formHtml: '',
    officialMode
  })).join('')}</div>
  ${accountCheckOpen?'<dialog class="account-dialog" id="accountDialog" aria-label="'+esc(t('social.connectAccount'))+'">'+localAccountForm(accountCheckOpen)+'</dialog>':''}
  ${renderZernioCard({ zernio: zernioState.status, preflight: zernioState.preflight, busy: zernioState.busy, officialMode })}
  ${zernioState.message ? '<div role="status">'+notice(esc(zernioState.message),zernioState.tone==='warn'?'warn':'info')+'</div>' : ''}
  ${renderAlertsPanel({ alerts: connPanel.overview?.alerts ?? [], filterStatus: connPanel.alertStatus, filterProvider: connPanel.alertProvider })}
`;
};
function pilotProposals(result) {
  const proposals = result?.proposals?.pieceProposals ?? [];
  if (!proposals.length) return '';
  return '<h3>Propuestas editoriales por plataforma</h3><p class="hint">Ejemplo sintético generado por reglas locales; no es una respuesta de Gemini ni una recomendación basada en métricas reales.</p><div class="grid pilot-proposals">' + proposals.flatMap(piece => Object.entries(piece.adaptations ?? {}).map(([network,a]) =>
    '<article class="pilot-proposal"><strong>' + esc(network) + ' · ' + esc(piece.label) + '</strong><h4>Título ES</h4><p>' + esc(a.titleEs) + '</p><h4>Descripción ES</h4><p>' + esc(a.descriptionEs) + '</p><details><summary>Versión EN y etiquetas</summary><p>' + esc(a.titleEn) + '</p><p>' + esc(a.descriptionEn) + '</p><p>' + esc((a.seoTags ?? []).join(', ')) + '</p></details><p class="tags">' + esc((a.hashtags ?? []).join(' ')) + '</p></article>')).join('') + '</div>';
}
function editorialPilotCard() {
  const { running, result, aiStatus, error } = S.editorialPilot;
  const providerRows = (aiStatus?.providers ?? []).map(p => [esc(p.provider), esc(p.adapterStatus), esc(p.apiVersion)]);
  const statusBlock = aiStatus ? '<div class="status-list"><div class="row between"><span>Persistencia motor IA</span><strong>' + esc(aiStatus.persistence) + '</strong></div><div class="row between"><span>Tokens en reposo</span><strong>' + esc(aiStatus.idle?.idleTokensConsumed ?? 0) + '</strong></div></div>' + (providerRows.length ? table(['Proveedor', 'Estado adaptador', 'API'], providerRows) : '') : '';
  const summary = result ? '<div class="status-list"><div class="row between"><span>Modo</span><strong>' + esc(result.mode) + '</strong></div><div class="row between"><span>Tokens consumidos</span><strong id="pilotTokens">' + esc(result.aiTokensConsumed) + '</strong></div><div class="row between"><span>Gasto adicional USD</span><strong>' + esc(result.estimatedAdditionalCost) + '</strong></div><div class="row between"><span>Acciones remotas</span><strong>Ninguna</strong></div></div>' + table(['Pieza', 'Red', 'Estado'], (result.batchResult?.results ?? []).map(x => [esc(x.pieceId), esc(x.platform), esc(x.state)])) + pilotProposals(result) + statusBlock : '';
  return card('Piloto editorial conectado al backend · SIMULACIÓN', '<p class="hint">Ejecuta el motor editorial local, sin llamar a Gemini, con un canal ficticio y datos sintéticos, sin credenciales ni publicaciones. Los resultados no persisten después de reiniciar.</p>' +
    button(running ? 'Ejecutando…' : 'Ejecutar piloto editorial', { accion: 'editorial-pilot', variante: 'primary', disabled: running }) +
    (error ? notice('Piloto no disponible: ' + esc(error), 'warn') : '') + summary);
}

async function executeEditorialPilot() {
  if (S.editorialPilot.running) return;
  S.editorialPilot = { running: true, result: null, aiStatus: null, error: null }; render();
  try {
    const [pilot, status] = await Promise.all([runEditorialPilot(), loadAiStatus()]);
    S.editorialPilot.result = pilot;
    S.editorialPilot.aiStatus = status;
  }
  catch (e) { S.editorialPilot.error = e.code ?? 'PILOT_UNAVAILABLE'; }
  finally { S.editorialPilot.running = false; if (current() === 'ia') render(); }
}

const aiLocal={open:null,busy:false,connections:[],message:''};
const localAgents={status:null,selected:'gemini',busy:false,busyProviders:new Set(),pollTimers:new Map(),loginWindows:new Map(),loginOpened:new Map()};
const museWebUi={handoff:null,replyDraft:'',lastResult:null,revealedToken:null,connector:null,cloudflare:null};
const editorialBatch={active:null,notifications:[],busy:false,pollTimer:null,pollFailures:0,pollError:'',replyDraft:'',lastNotifiedId:null};
function notifyDiscreetly(item){
 if(!item||item.id===editorialBatch.lastNotifiedId)return;
 editorialBatch.lastNotifiedId=item.id;
 showConnToast(`${item.title}: ${item.message}`,item.type==='batch_completed'?'ok':'info');
 try{
  if(typeof Notification!=='undefined'&&Notification.permission==='granted'){
   new Notification(item.title,{body:item.message,silent:true});
  }
 }catch{}
}
function stopBatchPoll(){
 if(editorialBatch.pollTimer){clearTimeout(editorialBatch.pollTimer);editorialBatch.pollTimer=null;}
}
function syncBatchCopiesToSchedule(batch){
 const s=cs(batch?.channelId||S.channelId)?.autoSchedule;
 if(!s||!batch?.pieces)return false;
 let added=false;
 for(const p of batch.pieces){
  if((p.status==='done'||p.status==='completed')&&Array.isArray(p.copies)&&p.copies.length){
   s.failures.delete(p.pieceId);
   for(const copy of p.copies){
    const key=p.pieceId+'-'+copy.network;
    if(!s.copies.has(key))added=true;
    s.copies.set(key,{
     ...copy,
     provider:(copy.consensusTrace?.executionOrder??[]).map(x=>x.toUpperCase()).join(' → ')||'GEMINI → MUSE → GPT → CLAUDE',
     selection:`Lote colectivo (${batch.participationMode??'resiliente'})`,
     consensusTrace:copy.consensusTrace,
     hadText:copy.hadText??true,
     visualFrames:copy.visualFrames??p.visualFrames??0,
     audio:copy.audio??p.audio??'text'
    });
   }
  }else if(p.status==='failed'||p.status==='excluded'){
   s.failures.set(p.pieceId,p.errorCode??'PIECE_EXCLUDED');
  }
 }
 if(batch.message)s.message=batch.message;
 return added;
}
function patchBatchPanel(){
 patchRealAiStage();
 const host=main.querySelector('[data-live-batch-panel]');
 if(!host)return false;
 const draftEl=host.querySelector('#batchMuseReply');
 if(draftEl)editorialBatch.replyDraft=draftEl.value;
 const next=renderBackgroundBatchPanel({
  batch:editorialBatch.active,
  notifications:editorialBatch.notifications,
  busy:editorialBatch.busy,
  replyDraft:editorialBatch.replyDraft,
  pollError:editorialBatch.pollError,
  museConnector:museWebUi.connector??localAgents.status?.museConnector??null
 });
 if(host.__mrBatchHtml!==next){
  const hadFocus=document.activeElement?.id==='batchMuseReply';
  host.innerHTML=next;
  host.__mrBatchHtml=next;
  const restored=host.querySelector('#batchMuseReply');
  if(restored&&editorialBatch.replyDraft&&!restored.value)restored.value=editorialBatch.replyDraft;
  if(hadFocus&&restored)restored.focus();
 }
 return true;
}
function scheduleBatchPoll(batchId){
 stopBatchPoll();
 if(!batchId)return;
 const channelId=S.channelId;
 editorialBatch.pollTimer=setTimeout(async()=>{
  try{
   const res=await loadEditorialBatch({channelId,batchId});
   if(S.channelId!==channelId||editorialBatch.active?.batchId!==batchId)return;
   if(res?.museConnector)museWebUi.connector=res.museConnector;
   if(res?.cloudflareTunnel)museWebUi.cloudflare=res.cloudflareTunnel;
   if(!res?.batch)throw Error('BATCH_STATUS_UNAVAILABLE');
   if(res?.batch){
    editorialBatch.pollFailures=0;editorialBatch.pollError='';
    editorialBatch.active=res.batch;
    editorialBatch.notifications=res.notifications??[];
    const unread=(editorialBatch.notifications??[]).find(n=>!n.read);
    if(unread)notifyDiscreetly(unread);
    const copiesAdded=syncBatchCopiesToSchedule(res.batch);
    if(copiesAdded&&current()==='calendario')render();
    else if(current()==='dashboard')render({background:true});
    else if(!patchBatchPanel()&&current()==='ia')patchIaAgentPanel();
    if(res.batch.status==='running'||res.batch.status==='awaiting_muse_batch')scheduleBatchPoll(batchId);
    else stopBatchPoll();
    syncBrainPollTimer();
   }
  }catch{if(S.channelId!==channelId||editorialBatch.active?.batchId!==batchId)return;editorialBatch.pollFailures++;editorialBatch.pollError='No se pudo actualizar el estado de la cola. Reconectando al servidor local; no se repite la consulta IA.';patchBatchPanel();scheduleBatchPoll(batchId);}
 },Math.min(15000,2500*Math.max(1,editorialBatch.pollFailures)));
}
async function refreshEditorialBatch(){
 const requestedChannel=S.channelId;
 try{
  const res=await loadEditorialBatch({channelId:requestedChannel});
  if(S.channelId!==requestedChannel)return;
  if(res?.museConnector)museWebUi.connector=res.museConnector;
  if(res?.cloudflareTunnel)museWebUi.cloudflare=res.cloudflareTunnel;
  editorialBatch.active=res?.batch??null;
  editorialBatch.notifications=res?.notifications??[];
  if(editorialBatch.active){
   syncBatchCopiesToSchedule(editorialBatch.active);
   if(editorialBatch.active.status==='running'||editorialBatch.active.status==='awaiting_muse_batch')scheduleBatchPoll(editorialBatch.active.batchId);
  }
  if(current()==='dashboard')render({background:true});
  else if(!patchBatchPanel()&&current()==='ia')patchIaAgentPanel();
 }catch{}
}
async function executeBatchUiAction(action,batchId=null){
 if(editorialBatch.busy)return;
 const targetId=batchId||editorialBatch.active?.batchId;
 if(action==='submit_muse_batch'){
  const txt=document.getElementById('batchMuseReply')?.value?.trim()??'';
  if(!txt){showConnToast('Pega primero la respuesta JSON real devuelta por Muse AI Web.','warn');patchBatchPanel();return;}
  editorialBatch.replyDraft=txt;
 }
 editorialBatch.busy=true;
 if(!patchBatchPanel())render();
 try{
  const payload=action==='ack_notifications'
   ? {action:'ack_notifications',all:true}
   : action==='submit_muse_batch'
    ? {action:'submit_muse_batch',batchId:targetId,responseText:editorialBatch.replyDraft,confirmed:true}
    : {action,batchId:targetId};
  const res=await runEditorialBatchAction(payload);
  if(res?.batch){
   editorialBatch.active=res.batch;
   syncBatchCopiesToSchedule(res.batch);
   if(res.batch.status==='running'||res.batch.status==='awaiting_muse_batch')scheduleBatchPoll(res.batch.batchId);
   else stopBatchPoll();
   syncBrainPollTimer();
  }
  if(res?.notifications)editorialBatch.notifications=res.notifications;
  if(action==='submit_muse_batch'){
   editorialBatch.replyDraft='';
   showConnToast(`Muse AI Web validado (${(res.acceptedIds??[]).length} pieza(s)). GPT y Claude continúan en segundo plano.`,'ok');
  }
 }catch(e){showConnToast('Cola editorial: '+(e.code??e.message??'ERROR'),'error');}
 finally{editorialBatch.busy=false;if(!patchBatchPanel())render();}
}
const AI_PROVIDER_ORDER=['gemini','muse','gpt','claude'];
const aiPortals={gemini:{name:'Gemini',login:'https://gemini.google.com/',keys:'https://aistudio.google.com/apikey'},gpt:{name:'GPT',login:'https://chatgpt.com/',keys:'https://platform.openai.com/api-keys'},claude:{name:'Claude',login:'https://claude.ai/',keys:'https://console.anthropic.com/settings/keys'},muse:{name:'Muse AI Web',login:'https://muse.ai/'}};
function patchIaAgentPanel(){
 if(current()==='ia'&&main.dataset.route==='ia'&&!aiLocal.open){
  render({background:true});
  return true;
 }
 return false;
}
function applyLocalAgentStatus(r){
 if(!r?.agents)return false;
 const next={...r,officialMode:r.officialMode!==false};
 const changed=JSON.stringify(localAgents.status?.agents)!==JSON.stringify(next.agents)||localAgents.status?.officialMode!==next.officialMode;
 localAgents.status=next;return changed;
}
function closeLocalAgentWindow(provider){
 const popup=localAgents.loginWindows.get(provider);
 try{if(popup&&!popup.closed&&!localAgents.loginOpened.has(provider))popup.close();}catch{}
 localAgents.loginWindows.delete(provider);localAgents.loginOpened.delete(provider);
}
function openLocalAgentAuthorization(provider,value){
 const url=agentAuthUrl(provider,value);
 if(!url||localAgents.loginOpened.has(provider))return;
 const popup=localAgents.loginWindows.get(provider);
 try{if(popup&&!popup.closed){popup.location.replace(url);localAgents.loginOpened.set(provider,true);}}catch{}
}
async function refreshLocalAgents(){
 try{
  const r=await loadLocalAgentsStatus();const changed=applyLocalAgentStatus(r);
  for(const [provider,a] of Object.entries(r.agents??{}))if(a.login?.status==='pending'&&!localAgents.pollTimers.has(provider))startLocalAgentPoll(provider);
  if(changed&&['ia','dashboard'].includes(current()))render({background:true});
 }catch(e){if(current()==='ia'){showConnToast('No se pudo consultar los agentes: '+(e.code??'ERROR'),'error');render();}}
}
function stopLocalAgentPoll(provider){
 const job=localAgents.pollTimers.get(provider);
 if(job){clearTimeout(job.timer);localAgents.pollTimers.delete(provider);}
}
function startLocalAgentPoll(provider){
 stopLocalAgentPoll(provider);
 const job={started:Date.now(),timer:null};
 localAgents.pollTimers.set(provider,job);
 const tick=async()=>{
  if(localAgents.pollTimers.get(provider)!==job)return;
  if(Date.now()-job.started>600000){
   stopLocalAgentPoll(provider);closeLocalAgentWindow(provider);
   showConnToast(provider.toUpperCase()+': tiempo de autorización agotado; pulsa Reconectar.','warn');if(current()==='ia')render();return;
  }
  try{
   const r=await runLocalAgentAction({action:'poll_login',provider});
   if(localAgents.pollTimers.get(provider)!==job)return;
   const changed=applyLocalAgentStatus(r);
   if(r.login?.status==='pending'){
    openLocalAgentAuthorization(provider,r.login.authUrl);
    job.timer=setTimeout(tick,1800);
   }else{
    stopLocalAgentPoll(provider);closeLocalAgentWindow(provider);
    const verified=r.login?.status==='completed'&&r.agents?.[provider]?.status==='ON';
    showConnToast(verified?provider.toUpperCase()+': sesión oficial verificada.':provider.toUpperCase()+': '+(r.login?.error??r.agents?.[provider]?.lastError?.message??'Autorización no verificada. Pulsa Verificar conexión.'),verified?'ok':'warn');
   }
   if(current()==='ia'&&(changed||r.login?.status!=='pending'))render({background:true});
   }catch(e){
   if(localAgents.pollTimers.get(provider)!==job)return;
   stopLocalAgentPoll(provider);closeLocalAgentWindow(provider);
   showConnToast(provider.toUpperCase()+': no se pudo consultar autorización ('+(e.code??'ERROR')+'). Pulsa Verificar conexión.','error');
   if(current()==='ia')render();
  }
 };
 job.timer=setTimeout(tick,800);
}
async function executeLocalAgentAction(action,provider,extra={}){
 if(action==='install'&&!confirm('¿Autorizar la instalación/inicialización local de '+(aiPortals[provider]?.name??provider)+'? No se activa facturación.'))return;
 if(action==='disconnect'&&!confirm('¿Desconectar la sesión oficial de '+(aiPortals[provider]?.name??provider)+'? Las redes sociales no se verán afectadas.'))return;
 const isLogin=['login','reconnect','switch_account'].includes(action)&&provider;
 const isMuseWeb=provider==='muse';
 const isGlobal=action==='verify_all'||action==='check_updates';
 if((isGlobal&&localAgents.busy)||(provider&&localAgents.busyProviders.has(provider)))return;
 if(isLogin&&!isMuseWeb){
  if(localAgents.status?.agents?.[provider]?.login?.status==='pending')return;
  closeLocalAgentWindow(provider);
  const popup=window.open('about:blank','_blank');
  if(popup){try{popup.opener=null;popup.document.title='Autorización oficial';popup.document.body.textContent='Preparando el inicio de sesión de '+(aiPortals[provider]?.name??provider)+'…';}catch{}localAgents.loginWindows.set(provider,popup);}
  showConnToast((aiPortals[provider]?.name??provider)+': preparando autorización oficial…','info');
 } else if(isLogin&&isMuseWeb){
  showConnToast('Muse AI Web: abriendo portal oficial https://muse.ai/ en modo asistido…','info');
 }
 if(isGlobal)localAgents.busy=true;else if(provider)localAgents.busyProviders.add(provider);
 if(!patchIaAgentPanel())render();
 try{
  const r=await runLocalAgentAction({action,...(provider?{provider}:{}),...(action==='install'?{confirmed:true}:{}),...extra});
  applyLocalAgentStatus(r);
  if(isLogin&&isMuseWeb){
   showConnToast('Muse AI Web: inicia sesión en https://muse.ai/ con tu cuenta personal y luego pulsa "Confirmar sesión activa".','info');
  }else if(isLogin){
   openLocalAgentAuthorization(provider,r.login?.authUrl);
   startLocalAgentPoll(provider);
   showConnToast((aiPortals[provider]?.name??provider)+': completa el acceso oficial. Si no abre, usa el enlace que aparecerá en la tarjeta.','info');
  }else if(action==='cancel_login'&&provider){
   stopLocalAgentPoll(provider);closeLocalAgentWindow(provider);showConnToast((aiPortals[provider]?.name??provider)+': autorización cancelada.','info');
  }else if(action==='confirm_session'&&provider){
   const st=r.agent?.status??'OFF';showConnToast('Muse AI Web: sesión asistida confirmada ('+st+').',st==='ON'?'ok':'warn');
  }else if(action==='set_workspace_url'&&provider){
   showConnToast('Espacio de trabajo Muse AI guardado: '+(r.agent?.workspaceUrl||'actualizado'),'ok');
  }else if(action==='verify_all'){
   showConnToast('Verificación completada: '+(r.readyCount??0)+'/'+(r.totalCount??4)+' agentes listos.',r.allFourReady?'ok':'warn');
  }else if(action==='install')showConnToast((aiPortals[provider]?.name??provider)+': componente local verificado.','ok');
  else if(action==='disconnect'){if(isMuseWeb){museWebUi.handoff=null;museWebUi.replyDraft='';}showConnToast((aiPortals[provider]?.name??provider)+': sesión desconectada.','info');}
  else if(action==='select_model')showConnToast((aiPortals[provider]?.name??provider)+': modelo seleccionado actualizado.','ok');
  else if(action==='verify'&&provider){const st=r.agent?.status??'OFF';showConnToast((aiPortals[provider]?.name??provider)+': estado verificado ('+st+').',st==='ON'?'ok':'warn');}
 }catch(e){if(isLogin&&!isMuseWeb)closeLocalAgentWindow(provider);showConnToast((aiPortals[provider]?.name??provider??'IA')+': '+(e.code??e.message??'ERROR'),'error');}
 finally{if(isGlobal)localAgents.busy=false;else if(provider)localAgents.busyProviders.delete(provider);if(!patchIaAgentPanel())render();}
}
async function saveMuseWorkspaceUrlUi(){
 const workspaceUrl=document.getElementById('museWorkspaceUrl')?.value?.trim()||'';
 if(!workspaceUrl){showConnToast('Ingresa una URL HTTPS válida dentro de https://muse.ai/.','warn');if(!patchIaAgentPanel())render();return;}
 await executeLocalAgentAction('set_workspace_url','muse',{workspaceUrl});
}
async function confirmMuseWebSessionUi(){
 const confirmed=document.getElementById('museWebConfirmed')?.checked===true;
 if(!confirmed){showConnToast('Marca la casilla confirmando que iniciaste sesión personalmente en https://muse.ai/.','warn');if(!patchIaAgentPanel())render();return;}
 const accountName=document.getElementById('museWebName')?.value?.trim()||null;
 const accountEmail=document.getElementById('museWebEmail')?.value?.trim()||null;
 const plan=document.getElementById('museWebPlan')?.value?.trim()||null;
 const model=document.getElementById('museWebModel')?.value?.trim()||null;
 const promotionalBalance=document.getElementById('museWebPromo')?.value?.trim()||null;
 await executeLocalAgentAction('confirm_session','muse',{confirmedByUser:true,accountName,accountEmail,plan,model,promotionalBalance,liveCheck:true});
}
async function createMuseWebTestHandoffUi(){
 if(localAgents.busyProviders.has('muse'))return;
 if(!confirm('¿Preparar una prueba editorial corta en modo asistido para Muse AI Web (sin cargos ni envío automático)?'))return;
 localAgents.busyProviders.add('muse');
 if(!patchIaAgentPanel())render();
 try{
  const r=await runLocalAgentAction({
   action:'create_assisted_handoff',
   provider:'muse',
   confirmed:true,
   pieceLabel:'Prueba editorial corta (Muse AI Web)',
   systemInstructions:'Eres Muse AI Web en el flujo editorial de MR AUTOPOST CLOUD. Devuelve una propuesta breve y creativa en español (máx. 2 frases) mejorando el gancho inicial sin inventar métricas.',
   prompt:'Tema de prueba: 3 hábitos breves de lectura activa diaria para retener mejor lo que estudias.'
  });
  applyLocalAgentStatus(r);
  museWebUi.handoff=r.handoff??null;
  museWebUi.replyDraft='';
  showConnToast('Prueba editorial corta lista. Copia el prompt en https://muse.ai/ y pega aquí la respuesta real de Muse.','info');
 }catch(e){showConnToast('Muse AI Web: '+(e.code??e.message??'ERROR'),'error');}
 finally{localAgents.busyProviders.delete('muse');if(!patchIaAgentPanel())render();}
}
async function submitMuseWebTestHandoffUi(){
 if(localAgents.busyProviders.has('muse')||!museWebUi.handoff)return;
 const reply=document.getElementById('museWebTestReply')?.value?.trim()??'';
 if(!reply){showConnToast('Pega primero la respuesta real devuelta por Muse AI Web.','warn');if(!patchIaAgentPanel())render();return;}
 localAgents.busyProviders.add('muse');
 museWebUi.replyDraft=reply;
 if(!patchIaAgentPanel())render();
 try{
  const r=await runLocalAgentAction({
   action:'submit_assisted_response',
   provider:'muse',
   confirmed:true,
   handoffId:museWebUi.handoff.handoffId,
   responseText:reply
  });
  applyLocalAgentStatus(r);
  museWebUi.lastResult=r.result??null;
  museWebUi.handoff=null;
  museWebUi.replyDraft='';
  showConnToast('Respuesta real de Muse AI Web validada y registrada ('+(r.result?.tokensUsed?.total??0)+' tokens observados, cero cargos).','ok');
 }catch(e){showConnToast('Muse AI Web: '+(e.code??e.message??'ERROR'),'error');}
 finally{localAgents.busyProviders.delete('muse');if(!patchIaAgentPanel())render();}
}
async function saveMuseConnectorConfigUi(){
 if(localAgents.busyProviders.has('muse'))return;
 const publicEndpointUrl=document.getElementById('museConnectorPublicUrl')?.value?.trim()||'';
 const publicEndpointApproved=document.getElementById('museConnectorPublicApproved')?.checked===true;
 const scheduledIntervalMinutes=Number(document.getElementById('museConnectorInterval')?.value||5);
 localAgents.busyProviders.add('muse');
 if(!patchIaAgentPanel())render();
 try{
  const r=await runLocalAgentAction({
   action:'muse_connector_configure',
   provider:'muse',
   publicEndpointUrl:publicEndpointUrl||null,
   publicEndpointApproved,
   scheduledIntervalMinutes
  });
  if(r?.museConnector)museWebUi.connector=r.museConnector;
  applyLocalAgentStatus(r);
  showConnToast(publicEndpointUrl&&publicEndpointApproved?'Conector HTTPS limitado de Muse guardado y aprobado.':'Configuración del conector MCP de Muse guardada en modo local aislado.','ok');
 }catch(e){showConnToast('Muse Connector: '+(e.message??e.code??'ERROR'),'error');}
 finally{localAgents.busyProviders.delete('muse');if(!patchIaAgentPanel())render();}
}
async function museConnectorTokenActionUi(rotate=false){
 if(localAgents.busyProviders.has('muse'))return;
 if(rotate&&!confirm('¿Rotar el token Bearer del conector MCP? Deberás actualizarlo en el Secure Credentials Store de Muse.'))return;
 localAgents.busyProviders.add('muse');
 if(!patchIaAgentPanel())render();
 try{
  const r=await runLocalAgentAction({action:rotate?'muse_connector_rotate_token':'muse_connector_reveal_token',provider:'muse'});
  if(r?.museConnector)museWebUi.connector=r.museConnector;
  museWebUi.revealedToken=r?.tokenInfo?.bearerToken??null;
  showConnToast(rotate?'Token Bearer rotado. Actualízalo en el Secure Credentials Store de Muse.':'Token Bearer visible temporalmente para copiarlo en Muse.','info');
 }catch(e){showConnToast('Muse Connector: '+(e.message??e.code??'ERROR'),'error');}
 finally{localAgents.busyProviders.delete('muse');if(!patchIaAgentPanel())render();}
}
async function saveCloudflareConfigUi(){
 if(localAgents.busyProviders.has('muse'))return;
 const publicHostnameUrl=document.getElementById('cfPublicHostnameUrl')?.value?.trim()||'';
 const tunnelTokenRaw=document.getElementById('cfTunnelToken')?.value?.trim()||'';
 const maxActiveMinutes=Number(document.getElementById('cfMaxActiveMinutes')?.value||45);
 const enabled=document.getElementById('cfEnabled')?.checked===true;
 localAgents.busyProviders.add('muse');
 if(!patchIaAgentPanel())render();
 try{
  const payload={action:'cloudflare_configure',provider:'muse',enabled,onDemandAutoManage:true,mode:'named_tunnel',publicHostnameUrl:publicHostnameUrl||null,maxActiveMinutes};
  if(tunnelTokenRaw)payload.tunnelToken=tunnelTokenRaw;
  const r=await runLocalAgentAction(payload);
  if(r?.cloudflareTunnel)museWebUi.cloudflare=r.cloudflareTunnel;
  if(r?.museConnector)museWebUi.connector=r.museConnector;
  applyLocalAgentStatus(r);
  showConnToast(enabled?'Cloudflare bajo demanda configurado (se encenderá solo cuando Muse tenga pendientes).':'Cloudflare guardado y apagado por defecto.','ok');
 }catch(e){showConnToast('Cloudflare: '+(e.message??e.code??'ERROR'),'error');}
 finally{localAgents.busyProviders.delete('muse');if(!patchIaAgentPanel())render();}
}
async function cloudflareControlUi(action){
 if(localAgents.busyProviders.has('muse'))return;
 localAgents.busyProviders.add('muse');
 if(!patchIaAgentPanel())render();
 try{
  const r=await runLocalAgentAction({action,provider:'muse'});
  if(r?.cloudflareTunnel)museWebUi.cloudflare=r.cloudflareTunnel;
  if(r?.museConnector)museWebUi.connector=r.museConnector;
  const cfState=r?.cloudflareTunnel?.state??'OK';
  showConnToast('Cloudflare ('+action.replace('cloudflare_','')+'): '+cfState,cfState==='ERROR'||cfState==='NOT_INSTALLED'?'warn':'ok');
 }catch(e){showConnToast('Cloudflare: '+(e.message??e.code??'ERROR'),'error');}
 finally{localAgents.busyProviders.delete('muse');if(!patchIaAgentPanel())render();}
}
function aiConnectionPanel(){
 // Keeps canonical provider order ['gpt','claude','gemini','muse'] and class="connection-list"
 const snap=connSnapshotFor(localAgents.selected);
 void snap; // Modelo seleccionado / Cuota / renderLedIndicator(snap) / ai-connection-row-disconnect:
 const activeConnector=museWebUi.connector??localAgents.status?.museConnector??null;
 const activeCf=museWebUi.cloudflare??localAgents.status?.cloudflareTunnel??null;
 return renderToast(connPanel.toast)+'<div data-live-batch-panel>'+renderBackgroundBatchPanel({batch:editorialBatch.active,notifications:editorialBatch.notifications,busy:editorialBatch.busy,replyDraft:editorialBatch.replyDraft,pollError:editorialBatch.pollError,museConnector:activeConnector})+'</div>'+renderLocalAgentsSection({
  localAgentsState:localAgents.status,
  selectedProvider:localAgents.selected,
  apiConnections:aiLocal.connections,
  busy:localAgents.busy,
  busyProviders:localAgents.busyProviders,
  officialMode:localAgents.status?.officialMode===true||connPanel.officialMode,
  museUi:museWebUi,
  museConnector:activeConnector,
  cloudflareTunnel:activeCf
 })+'<p class="hint">Abrir una cuenta o inicializar un componente no equivale a ON. Solo los agentes con sesión verificada participan en el motor editorial.</p>';
}
const siwc={profiles:[],active:null,models:[],busy:false,message:'',url:null};
function setSiwc(r){siwc.profiles=r.profiles??[];siwc.active=r.active??null;}
async function refreshSiwc(){try{const r=await chatgptAccountAction({action:'status'});setSiwc(r);if(current()==='ia')render();}catch{}}
function siwcPanel(){
 const p=siwc.profiles.find(x=>x.clientId===siwc.active);
 return '<section class="ai-auth-option"><strong>Cuenta ChatGPT · autorización oficial</strong><p>'+esc(p?(p.email??p.name??'Cuenta guardada')+' · '+(p.connected?'Sesión autorizada':p.renewable?'Sesión renovable':'Sesión cerrada')+' · '+(p.sharing?'Permiso de plan concedido':'Sin permiso de inferencia'):'Inicia sesión y autoriza tu cuenta en OpenAI.')+'</p><div class="row">'+button('Continuar con ChatGPT',{accion:'siwc-start',variante:'primary',disabled:siwc.busy})+(p?button('Reconectar cuenta guardada',{accion:'siwc-reconnect',disabled:siwc.busy}):'')+(p?button('Consultar modelos del plan',{accion:'siwc-models',disabled:siwc.busy||!p.sharing}):'')+(p?button('Cerrar sesión',{accion:'siwc-signout',disabled:siwc.busy}):'')+'</div>'+
 (siwc.profiles.length?'<label>Cuenta guardada<select id="siwcProfile"><option value="">Seleccionar</option>'+siwc.profiles.map(x=>'<option value="'+esc(x.clientId)+'" '+(x.clientId===siwc.active?'selected':'')+'>'+esc((x.email??'Registro pendiente')+' · '+x.clientId.slice(-8))+'</option>').join('')+'</select></label>'+button('Seleccionar cuenta',{accion:'siwc-select',disabled:siwc.busy}):'')+
 (siwc.url?'<p><a href="'+esc(siwc.url)+'" target="_blank" rel="noopener noreferrer">Abrir autorización oficial</a></p>':'')+
 (siwc.models.length?'<p>Modelos disponibles: '+esc(siwc.models.map(x=>x.displayName).join(', '))+'</p>':'')+
 '<p class="hint">La sesión y la consulta de modelos no habilitan aún el motor editorial. No se hacen llamadas de generación con esta cuenta hasta verificar la integración y tu límite de gasto. <a href="https://chatgpt.com/#settings/Usage" target="_blank" rel="noopener noreferrer">Administrar uso en ChatGPT</a></p><p role="status">'+esc(siwc.message)+'</p></section>';
}
async function siwcAction(action){
 if(siwc.busy)return;
 const start=action==='start'||action==='reconnect';
 if(action==='signout'&&!confirm('¿Cerrar la sesión autorizada de ChatGPT?'))return;
 const profileId=action==='select'?document.getElementById('siwcProfile')?.value:siwc.active;
 if(action==='select'&&!profileId)return;
 const popup=start?window.open('about:blank','_blank'):null;
 if(popup)popup.opener=null;
 siwc.busy=true;siwc.message='Comprobando…';siwc.models=[];siwc.url=null;render();
 try{
  if(start){
   const r=await chatgptAccountAction({action:'start',profileId:action==='reconnect'?profileId:null});
   const url=new URL(r.url);
   if(url.origin!=='https://auth.openai.com'||url.pathname!=='/api/accounts/authorize')throw Error('SIWC_URL_INVALID');
   siwc.url=url.href;if(popup)popup.location.replace(url.href);
   siwc.message='Autoriza la cuenta en la ventana oficial. El resultado aparecerá aquí.';render();
   const deadline=Date.now()+600000;
   while(Date.now()<deadline){
    await new Promise(resolve=>setTimeout(resolve,1200));
    const p=await chatgptAccountAction({action:'poll',state:r.state});
    if(p.result==='saved'){setSiwc(p);siwc.message='Cuenta guardada y verificada. Consulta los modelos del plan.';break;}
    if(p.result==='error'){setSiwc(p);throw Error(p.error??'SIWC_ERROR');}
    if(Date.now()+1200>=deadline)throw Error('SIWC_TIMEOUT');
   }
  }else{
   const r=await chatgptAccountAction({action,...(action==='select'?{profileId}:{})});setSiwc(r);
   if(action==='models'){siwc.models=r.models??[];siwc.message='Catálogo consultado. Aún no se ha generado contenido.';}
   else if(action==='signout')siwc.message=r.revoked?'Sesión cerrada y revocada.':'Sesión local cerrada; revocación remota no confirmada. Revisa ChatGPT.';
   else siwc.message='Cuenta seleccionada.';
  }
 }catch(e){siwc.message='No confirmado: '+(e.code??e.message??'SIWC_ERROR');}
 finally{siwc.busy=false;siwc.url=null;render();}
}
function aiConnectionDialog(){
 const id=aiLocal.open,p=aiPortals[id];if(!p)return '';
 const c=aiLocal.connections.find(x=>x.provider===id);
 return '<dialog id="aiConnectionDialog" class="ai-connection-dialog"><div class="row between"><h2>'+esc(p.name)+'</h2>'+button('Cerrar',{accion:'ai-connection-close',disabled:aiLocal.busy})+'</div>'+(id==='gpt'?siwcPanel():'')+(p.keys?'<div class="ai-auth-options"><section class="ai-auth-option"><strong>Acceso a tu cuenta</strong><p>Acceso manual: el portal conserva su propia sesión. No equivale a autorizar inferencia en este aplicativo.</p><div class="row"><a class="btn btn--secondary" href="'+p.login+'" target="_blank" rel="noopener noreferrer">Abrir portal (uso manual)</a></div></section><section class="ai-auth-option"><strong>Conexión automática mediante API</strong><p>Usa una clave oficial. Si inicias con PRUEBA_OFICIAL.bat y el almacén cifrado está disponible, se conserva entre reinicios. La inferencia puede generar cargos.</p><div class="row"><a class="btn btn--secondary" href="'+p.keys+'" target="_blank" rel="noopener noreferrer">Obtener API Key</a></div></section></div><label for="aiSecret">API Key</label><input id="aiSecret" type="password" autocomplete="new-password" data-lpignore="true" data-1p-ignore="true" spellcheck="false" placeholder="Pega aquí tu clave oficial"><div class="row">'+button('Verificar y conectar API',{accion:'ai-connection-connect',variante:'primary',disabled:aiLocal.busy})+(c?button('Desconectar',{accion:'ai-connection-disconnect',disabled:aiLocal.busy}):'')+'</div>'+(c?'<p class="hint">Clave verificada · '+c.models.length+' modelos devueltos por la API. '+(c.testedModel?'Modelo probado: '+esc(c.testedModel):'Prueba un modelo para preparar publicaciones.')+'</p><label for="aiTestModel">Modelo para prueba</label><select id="aiTestModel">'+c.models.map(m=>'<option>'+esc(m)+'</option>').join('')+'</select><p class="hint">La prueba envía un texto ficticio, una solicitud, hasta 256 tokens de salida solicitados. Puede generar cargos según tu proveedor.</p>'+button('Probar modelo',{accion:'ai-connection-test',disabled:aiLocal.busy}):''):'<p>Muse de Meta: acceso manual oficial. No hay una API de inferencia de suscripción verificada para este aplicativo.</p><p><a href="https://muse.ai/" target="_blank" rel="noopener noreferrer">Abrir Muse e iniciar sesión</a></p>')+'<p role="status">'+esc(aiLocal.message)+'</p></dialog>';
}
async function aiConnectionAction(action,providerOverride){
 if(aiLocal.busy)return;
 const provider=providerOverride??aiLocal.open,key=document.getElementById('aiSecret')?.value?.trim(),model=document.getElementById('aiTestModel')?.value;
 if(action==='connect'&&!key){aiLocal.message='Pega tu API Key.';render();return;}
 if(action==='test'&&!confirm('¿Autorizar una llamada real de prueba a '+aiPortals[provider]?.name+'? Puede consumir saldo de API.'))return;
 const payload={action,...(action!=='status'?{provider}:{}),...(action==='connect'?{key}:{}),...(action==='test'?{model,confirmed:true}:{})};
 const field=document.getElementById('aiSecret');if(field)field.value='';
 aiLocal.busy=true;aiLocal.message='Comprobando…';render();
 try{const result=await localAiConnection(payload);aiLocal.connections=result.connections??[];if(action==='connect'){showConnToast(`${aiPortals[provider]?.name??provider}: clave verificada. Consulta el estado de almacenamiento en la tarjeta.`,'ok');aiLocal.open=null;aiLocal.message='';}else{aiLocal.message=result.inference?'Prueba real completada · '+result.tokensUsed+' tokens reportados.':action==='disconnect'?'Conexión retirada.':'Conexiones actualizadas.';}void refreshConnectionsPanel(S.channelId);}
 catch(e){aiLocal.message='No confirmado: '+(e.code??'ERROR')+'. '+(e.code==='LOCAL_AI_DISABLED'?'Inicia el modo oficial local.':'Revisa clave, permisos, cuota o modelo.');if(e.code==='DEMO_SESSION_REQUIRED'||e.code==='LOCAL_AI_DISABLED')aiLocal.connections=[];else if(e.code==='PROVIDER_AUTH_FAILED')aiLocal.connections=aiLocal.connections.filter(c=>c.provider!==provider);}
 finally{aiLocal.busy=false;render();}
}

// Production monitor: only the server's batch or brain analysis snapshot may advance a stage.
const REAL_AGENT_ROLES={gemini:'01 · Cerebro principal',muse:'02 · Creatividad editorial (MCP automático)',gpt:'03 · SEO y posicionamiento',claude:'04 · Revisión editorial final'};
function realAiBatch(){
 const b=editorialBatch.active;
 return b&&b.channelId===S.channelId?b:null;
}
function activeBrainJob(){
 const j=brainAnalysisState.jobsByChannel.get(S.channelId);
 return j&&['running','awaiting_muse'].includes(j.status)?j:null;
}
function realAiStage(id){
 const batch=realAiBatch(),p=batch?.progress?.byAgent?.[id];
 const brainJob=activeBrainJob(),brainStage=brainJob?.agents?.[id]??brainJob?.stages?.[id];
 const a=localAgents.status?.agents?.[id];
 if(brainJob&&(!p||!p.total)){
  const bst=brainStage?.status||brainStage?.state||'';
  if(['running','processing','active','fetching'].includes(bst))return {label:'Cerebro IA analizando…',tone:'info',active:true,done:false};
  if(['awaiting_muse','waiting_muse','queued','pending'].includes(bst)||brainJob.currentAgent===id)return {label:id==='muse'?'Muse MCP procesando…':'Cerebro IA en progreso',tone:'info',active:true,done:false};
  if(['completed','done','ok'].includes(bst))return {label:'Cerebro IA completado',tone:'ok',active:false,done:true};
  if(['failed','error','timeout'].includes(bst))return {label:'Contingencia aplicada',tone:'warn',active:false,done:false};
 }
 if(!p||!p.total)return {label:a?.status==='ON'?(id==='muse'?'MCP persistente · bajo demanda':'Disponible · listo'):'Sin conexión',tone:'neutral',active:false,done:false};
 const count=p.completed+'/'+p.total;
 if(batch.status==='cancelled')return {label:'Lote cancelado · '+count,tone:'neutral',active:false,done:false};
 if(p.completed===p.total)return {label:'Completado · '+count,tone:'ok',active:false,done:true};
 if(p.failed>0)return {label:'Error · '+count,tone:'bad',active:false,done:false};
 if(p.awaitingUser>0)return {label:'Muse MCP procesando… '+count,tone:'info',active:true,done:false};
 if(batch.status==='running'&&p.running>0)return {label:'Procesando · '+count,tone:'info',active:true,done:false};
 if(batch.status==='paused')return {label:'En pausa · '+count,tone:'neutral',active:false,done:false};
 if(p.skipped>0)return {label:'Sustituido/parcial · '+count,tone:'warn',active:false,done:false};
 return {label:'En cola · '+count,tone:'neutral',active:false,done:false};
}
function realAiCoreLabel(){
 const brainJob=activeBrainJob();
 if(brainJob)return brainJob.status==='awaiting_muse'?'Cerebro IA · esperando respuesta MCP de Muse':'Cerebro IA analizando canal en tiempo real…';
 const b=realAiBatch();
 if(!b)return 'En espera · sin lote editorial';
 const p=b.progress??{};
 const all=AI_PROVIDER_ORDER.every(id=>{const a=p.byAgent?.[id];return a?.total>0&&a.completed===a.total;});
 if(b.status==='completed'&&all&&p.completedPieces===p.totalPieces)return 'Análisis editorial completado';
 if(b.status==='partial_completed')return 'Procesamiento parcial · '+(p.completedPieces??0)+'/'+(p.totalPieces??0);
 if(b.status==='completed')return 'Lote finalizado · revisar participación';
 if(b.status==='completed_with_errors')return 'Lote finalizado con errores';
 if(b.status==='awaiting_muse_batch')return 'Muse MCP automático · procesando lote pendiente';
 if(b.status==='paused')return 'Lote en pausa';
 if(b.status==='cancelled')return 'Lote cancelado';
 if(b.status==='running')return 'Procesamiento editorial paralelo · '+(p.completedPieces??0)+'/'+(p.totalPieces??0);
 return 'Estado del lote pendiente de confirmar';
}
function patchRealAiStage(){
 if(current()!=='ia'||main.dataset.route!=='ia')return;
 const anyActive=AI_PROVIDER_ORDER.some(id=>realAiStage(id).active)||Boolean(activeBrainJob())||brainAnalysisState.busy;
 brainHandle?.setActivity?.(anyActive?1:0);
 const core=main.querySelector('[data-real-ai-core]');
 if(core)core.textContent=realAiCoreLabel();
 for(const id of AI_PROVIDER_ORDER){
  const st=realAiStage(id),node=main.querySelector('[data-agent-node="'+id+'"]');
  if(node){
   node.classList.toggle('is-active',st.active);
   const status=node.querySelector('[data-real-agent-status]');
   if(status){const next=badge(st.label,st.tone);if(status.__mrStatus!==next){status.innerHTML=next;status.__mrStatus=next;}}
  }
  const link=main.querySelector('[data-ai-link="'+id+'"]'),pulse=main.querySelector('[data-ai-pulse="'+id+'"]');
  link?.classList.toggle('is-active',st.active);
  link?.classList.toggle('is-done',st.done);
  pulse?.classList.toggle('is-active',st.active);
 }
}
V.ia = () => {
 const nodes=AI_PROVIDER_ORDER.map((id,i)=>{
  const st=realAiStage(id);
  return '<button type="button" class="agent-node agent-node--'+i+(st.active?' is-active':'')+'" data-action="local-agent-focus:'+id+'" data-agent-node="'+id+'"><span class="ai-logo ai-logo--'+id+'" aria-hidden="true">'+aiProviderLogo(id,'stage')+'</span><strong>'+esc(aiPortals[id].name)+'</strong><span>'+esc(REAL_AGENT_ROLES[id])+'</span><span data-real-agent-status>'+badge(st.label,st.tone)+'</span></button>';
 }).join('');
 const links=AI_PROVIDER_ORDER.map((id,i)=>{
  const st=realAiStage(id);
  return '<path id="aiPath'+i+'" data-ai-link="'+id+'" class="ai-link '+(st.active?'is-active':st.done?'is-done':'')+'" d="M 0 0 C 0 0, 0 0, 0 0" marker-end="url(#aiArrow)"/><circle data-ai-endpoint-start="'+id+'" class="ai-endpoint" r="4"/><circle data-ai-endpoint-end="'+id+'" class="ai-endpoint ai-endpoint--core" r="4"/><circle data-ai-pulse="'+id+'" class="ai-pulse '+(st.active?'is-active':'')+'" r="5"><animateMotion dur="1.6s" repeatCount="indefinite" path="M 0 0 C 0 0, 0 0, 0 0"/></circle>';
 }).join('');
 return pageHead(t('ai.title'),t('ai.subtitle'))+
 '<section class="card ai-command"><div class="card__body"><div data-live-agent-panel>'+aiConnectionPanel()+'</div><div class="ai-stage"><div class="ai-core ai-core--brain"><canvas id="brainCanvas" class="brain-canvas" width="360" height="360" role="img" aria-label="Cerebro digital MR"></canvas><strong>MR · Gemini</strong><small data-real-ai-core role="status">'+esc(realAiCoreLabel())+'</small></div>'+nodes+'<svg class="ai-links" viewBox="0 0 1000 600" preserveAspectRatio="none" aria-hidden="true"><defs><marker id="aiArrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0 0 L8 4 L0 8 z" class="ai-arrow"/></marker></defs>'+links+'</svg></div>'+
 '<p class="hint">YouTube → Gemini → Muse AI Web → GPT → Claude</p>'+
 '<div class="row">'+button(brainAnalysisState.busy?t('dashboard.analyzingChannel'):t('dashboard.analyzeBrain'),{accion:'brain-analyze',variante:'primary',disabled:brainAnalysisState.busy})+button(t('common.goToUpload'),{accion:'go:carga',icon:'upload'})+button(t('common.viewSchedule'),{accion:'go:calendario',icon:'calendar'})+'</div>'+
 renderBrainAnalysisCard(brainAnalysisState.byChannel.get(S.channelId)??null,{job:brainAnalysisState.jobsByChannel.get(S.channelId)??null,busy:brainAnalysisState.busy,error:brainAnalysisState.error})+
 aiConnectionDialog()+'</div></section>';
};
function exceptionPanel(){
 const c=cs(),o=c.organized;
 const pieces=(o?.videos??[]).map(v=>({format:v.slot==='carousel-video'?'music':'narrated',networks:chosenNetworks(c,String(v.index))}));
 if(o?.records.some(r=>r.slot.startsWith('slide:')))pieces.push({format:'photos',networks:chosenNetworks(c,'slides')});
 const rows=relevantExceptions(pieces);
 const labels={ui_review:'UI',api_test:'API',manual:'Manual',blocked:t('common.pending')};
 return rows.length?'<details class="card details-card"><summary>'+esc(t('requests.exceptionsTitle'))+' · '+rows.length+'</summary><div class="card__body">'+table([t('transfers.tableNetwork'),t('transfers.tablePiece'),t('transfers.tableState'),t('transfers.tableDetail')],rows.map(x=>[platformLogo(x.platform),esc(x.label),esc(labels[x.status]||x.status),esc(x.reason)+' <a href="'+esc(x.url)+'" target="_blank" rel="noopener noreferrer">↗</a>']))+'</div></details>':'';
}
V.solicitudes = () => { const w = warnings(); const errors = w.filter((x) => x.nivel === 'error').length; return `${pageHead(t('requests.title'), t('requests.subtitle'))}
  <div class="kpis">${kpi(t('nav.solicitudes'), w.length, t('common.pending'))}${kpi(t('recognition.issuesTitle'), errors, t('common.pending'))}${kpi(t('requests.exceptionsTitle'), w.length - errors, t('common.pending'))}</div>
  <div class="row">${button(t('social.clearResolved'),{accion:'clear-connection-notices'})}${button(t('common.refresh'),{accion:'refresh-notices'})}</div>
  ${w.length ? card(t('common.pending'), table([t('recognition.tableStatus'), t('transfers.tableDetail')], w.map((x) => [badge(x.nivel, x.nivel === 'error' ? 'bad' : 'warn'), `<ul class="note-list">${String(x.texto).split(' · ').filter(Boolean).map((p) => `<li>${esc(p)}</li>`).join('')}</ul>`]))) : empty(t('requests.noPending'))}${exceptionPanel()}`; };
V.pausa = () => `${pageHead(t('pause.title'), t('pause.subtitle'))}
  ${card(t('pause.title'), `<div class="row">${badge(S.pausedAll ? t('dashboard.paused') : t('common.off'), S.pausedAll ? 'warn' : 'ok')}${badge(`${S.pausedChan.size}`, S.pausedChan.size ? 'warn' : 'neutral')}</div>`)}
  ${card(t('pause.globalPause'), toggle('pAll', t('pause.globalPause'), S.pausedAll, 'pause:all'))}
  ${card(t('pause.channelPause'), `<div class="pause-list">${activeChannelList().map((c) => `<div class="pause-row">${toggle('p-' + c.id, c.nombre, S.pausedChan.has(c.id), 'pause:' + c.id)}${badge(c.realBrand ? t('app.officialMode') : t('common.notConfigured'), c.realBrand ? 'ok' : 'neutral')}</div>`).join('') || empty(t('channels.emptyOfficial'))}</div>${brandState.officialMode ? '' : `<p class="hint">${esc(t('pause.pauseHint'))}</p>`}`)}`;

function renderOwnerAuthPanel({ inline = false } = {}) {
  const st = ownerAuthState.status;
  const configured = Boolean(st?.configured);
  const unlocked = Boolean(st?.unlocked);
  const expText = st?.expiresAt ? new Date(st.expiresAt).toLocaleString('es-PE', { timeZone: 'America/Lima' }) : '—';
  const ttlOpts = [['30','30 minutos'],['240','4 horas'],['480','8 horas (recomendado)'],['1440','24 horas'],['10080','7 días']].map(([v,l]) => `<option value="${v}" ${String(st?.defaultTtlMinutes || 480) === v ? 'selected' : ''}>${l}</option>`).join('');
  const statusRow = `<div class="row between"><div><strong>Estado de autorización del propietario:</strong> ${unlocked ? badge('Sesión autorizada', 'ok') : configured ? badge('Bloqueada · requiere clave', 'warn') : badge('Sin configurar', 'info')}</div><small class="hint">${unlocked ? 'Vigencia hasta: ' + esc(expText) + (st?.persistentAcrossRestarts ? ' · persiste entre reinicios' : ' · solo sesión actual') : 'Independiente de Token Bearer Muse, Cloudflare y OAuth.'}</small></div>`;
  let body = '';
  if (!configured) {
    body = `<p class="hint">Configura una clave privada de aprobación propia (mín. 8 caracteres) almacenada con scrypt local independiente de DPAPI/connections.enc.</p>` +
      `<div class="owner-auth-grid"><label>Nueva clave privada<input id="ownerSetupKey" type="password" autocomplete="new-password" minlength="8" placeholder="Mínimo 8 caracteres"></label><label>Confirmar clave<input id="ownerSetupConfirm" type="password" autocomplete="new-password" minlength="8"></label><label>Vigencia de sesión<select id="ownerSetupTtl">${ttlOpts}</select></label></div>` +
      `<label class="muse-web-check"><input id="ownerSetupPersist" type="checkbox"> Mantener autorización tras reiniciar este servidor local</label>` +
      `<div class="row">${button('Guardar clave y autorizar sesión', { accion: 'owner-auth-setup', variante: 'primary', disabled: ownerAuthState.busy })}</div>`;
  } else if (!unlocked) {
    const keyId = inline ? 'scheduleOwnerKey' : 'ownerUnlockKey';
    const ttlId = inline ? 'scheduleOwnerTtl' : 'ownerUnlockTtl';
    const persistId = inline ? 'scheduleOwnerPersist' : 'ownerUnlockPersist';
    const btnAction = inline ? 'owner-auth-unlock-inline' : 'owner-auth-unlock';
    body = `<p class="hint">Desbloquea la sesión una vez con tu clave privada local para aprobar envíos sin volver a escribirla en cada plataforma.</p>` +
      `<div class="owner-auth-grid"><label>Clave privada del propietario<input id="${keyId}" type="password" autocomplete="current-password" placeholder="Introduce tu clave privada"></label><label>Vigencia<select id="${ttlId}">${ttlOpts}</select></label></div>` +
      `<label class="muse-web-check"><input id="${persistId}" type="checkbox" ${st?.persistentAcrossRestarts ? 'checked' : ''}> Conservar autorización tras reinicios</label>` +
      `<div class="row">${button('Autorizar sesión', { accion: btnAction, variante: 'primary', disabled: ownerAuthState.busy })}${inline ? '' : button('¿Olvidaste tu clave?', { accion: 'owner-auth-recovery-request', disabled: ownerAuthState.busy })}</div>`;
  } else {
    body = `<div class="row">${button('Cerrar autorización', { accion: 'owner-auth-revoke', disabled: ownerAuthState.busy })}</div>` +
      (inline ? '' : `<details class="technical-details"><summary>Cambiar clave privada del propietario</summary><div class="owner-auth-grid"><label>Clave actual<input id="ownerCurKey" type="password" autocomplete="current-password"></label><label>Nueva clave (mín. 8 caracteres)<input id="ownerNewKey" type="password" autocomplete="new-password" minlength="8"></label><label>Confirmar nueva clave<input id="ownerNewConfirm" type="password" autocomplete="new-password" minlength="8"></label></div><div class="row">${button('Actualizar clave privada', { accion: 'owner-auth-change', disabled: ownerAuthState.busy })}</div></details>`);
  }
  const recoveryHtml = (!inline && ownerAuthState.showRecovery)
    ? `<div class="muse-web-box"><strong>Recuperación local segura (sin dañar bóveda DPAPI)</strong><p class="hint">Se generó un código temporal en el archivo local del equipo: <code>${esc(ownerAuthState.recoveryPath || 'owner-recovery-code.txt')}</code></p><div class="owner-auth-grid"><label>Código de recuperación local<input id="ownerRecoveryCode" type="text" placeholder="Código del archivo local"></label><label>Nueva clave (mín. 12 caracteres)<input id="ownerRecoveryNewKey" type="password" minlength="12"></label><label>Confirmar nueva clave<input id="ownerRecoveryConfirm" type="password" minlength="12"></label></div><div class="row">${button('Restablecer clave privada', { accion: 'owner-auth-recovery-confirm', variante: 'primary', disabled: ownerAuthState.busy })}</div></div>`
    : '';
  return `<div class="owner-auth-panel">${statusRow}${body}${recoveryHtml}${ownerAuthState.message ? `<p class="hint" role="status">${esc(ownerAuthState.message)}</p>` : ''}</div>`;
}

V.configuracion = () => pageHead(t('settings.title'), t('settings.subtitle')) +
  card(t('settings.title'),
    '<div class="settings-grid">' +
      '<label>' + esc(t('settings.languagePref')) + '<select id="prefLanguage">' + SUPPORTED_LANGUAGES.map(l => '<option value="' + l.code + '"' + (getLanguage() === l.code ? ' selected' : '') + '>' + esc(l.label) + '</option>').join('') + '</select></label>' +
      '<label>' + esc(t('settings.timezonePref')) + '<select id="prefTimezone">' + TIMEZONE_OPTIONS.map(([v, l]) => '<option value="' + esc(v) + '"' + (prefs.timezone === v ? ' selected' : '') + '>' + esc(l) + '</option>').join('') + '</select></label>' +
      '<label>' + esc(t('settings.themePref')) + '<select id="prefTheme">' + [['auto', t('app.themeAuto')], ['dark', t('app.themeDark')], ['light', t('app.themeLight')]].map(([v, l]) => '<option value="' + v + '"' + (themeMode === v ? ' selected' : '') + '>' + esc(l) + '</option>').join('') + '</select></label>' +
      '<label>' + esc(t('settings.calendarPref')) + '<select id="prefCalendar">' + [['month', 'Mes'], ['week', 'Semana'], ['day', 'Día'], ['kanban', 'Kanban'], ['list', 'Lista']].map(([v, l]) => '<option value="' + v + '"' + (prefs.calendarView === v ? ' selected' : '') + '>' + esc(l) + '</option>').join('') + '</select></label>' +
    '</div>' +
    button(t('common.save'), { accion: 'save-preferences', variante: 'primary' }) +
    (settingsMessage ? '<p role="status">' + esc(settingsMessage) + '</p>' : '')
  ) +
  card(t('settings.ownerAuthTitle'), renderOwnerAuthPanel({ inline: false })) +
  card(t('settings.securitySummary'), '<p>' + esc(t('settings.securitySummary')) + '</p><div class="row">' + button(t('nav.redes'), { accion: 'go:redes' }) + button(t('nav.ia'), { accion: 'go:ia' }) + button(t('nav.laboratorio'), { accion: 'go:laboratorio' }) + '</div>');

V.laboratorio = () => {
  const brand = brandState.brands.find(b => b.id === S.channelId) || null;
  const accounts = selectedBrandAccounts(brand);
  return renderTestLabPanel({
    brand,
    accounts,
    pieces: schedulePieces(cs()),
    labState,
    ownerAuthStatus: ownerAuthState.status,
    busy: labState.busy
  });
};
function persistLocalPrefs(next) {
  localStorage.setItem('mr-autopost-local-preferences-v1', JSON.stringify(next));
}
function savePreferences() {
  const th = document.getElementById('prefTheme')?.value;
  const v = document.getElementById('prefCalendar')?.value;
  const langEl = document.getElementById('prefLanguage')?.value;
  const tzEl = document.getElementById('prefTimezone')?.value;
  if (!['auto', 'dark', 'light'].includes(th) || !allowedViews.includes(v)) return;
  prefs.calendarView = v;
  prefs.showDemo = false;
  if (langEl) { prefs.language = normalizeLanguage(langEl); setLanguage(prefs.language); }
  if (tzEl && tzEl.trim()) prefs.timezone = tzEl.trim();
  themeMode = th; applyTheme(th); S.calendar.view = v; S.calendar.offset = 0;
  try {
    persistLocalPrefs({ calendarView: v, showDemo: prefs.showDemo, language: prefs.language, timezone: prefs.timezone });
    localStorage.setItem('theme', th);
    settingsMessage = t('common.saveChanges');
  } catch { settingsMessage = t('common.saveChanges'); }
  render();
}
// ---- Render / navegación ----
const main = document.getElementById('main'), nav = document.getElementById('nav');
const channelButton = document.getElementById('channelButton'), channelMenu = document.getElementById('channelMenu'), channelOptions = document.getElementById('channelOptions'), channelSearch = document.getElementById('channelSearch');
// Failed official photos fall back to the initial; no inline event handlers or external requests.
document.addEventListener('error', e => {
  if (e.target instanceof HTMLImageElement && e.target.hasAttribute('data-profile-image')) {
    const image=e.target;
    const fallback=image.getAttribute('data-profile-fallback');
    if(fallback && fallback !== image.getAttribute('src')){
      image.removeAttribute('data-profile-fallback');
      const label='Imagen de la marca (foto de la red no disponible)';
      image.parentElement?.setAttribute('aria-label',label);
      image.parentElement?.setAttribute('title',label);
      image.src=fallback;
    }else image.remove();
  }
}, true);
function renderChannelPicker() {
  const list = activeChannelList();
  const isAll = brandState.officialMode && S.channelId === '__all__';
  const c = isAll
    ? { id: '__all__', nombre: t('app.allChannels'), tema: t('app.allChannelsMeta'), realBrand: true }
    : (list.find((x) => x.id === S.channelId) ?? list[0] ?? { id: S.channelId || 'demo', nombre: t('app.allChannels'), tema: t('app.allChannelsMeta'), realBrand: brandState.officialMode });
  const avEl = document.getElementById('channelAvatar');
  const initial = isAll ? 'MR' : (c.nombre || '?').slice(0, 1).toUpperCase();
  avEl.classList.toggle('chan-avatar--photo', Boolean(c.avatarProxyUrl));
  avEl.innerHTML = esc(initial) + (c.avatarProxyUrl ? `<img data-profile-image src="${esc(c.avatarProxyUrl)}" alt="">` : '');
  document.getElementById('channelName').textContent = c.nombre;
  document.getElementById('channelMeta').textContent = c.realBrand ? c.tema : (channelStatus(c) + ' · ' + c.tema);
  channelButton.setAttribute('aria-expanded', String(S.channelMenuOpen));
  channelMenu.hidden = !S.channelMenuOpen;
  const q = S.channelQuery.toLowerCase();
  const allOption = brandState.officialMode && list.length
    ? `<button type="button" role="option" aria-selected="${isAll}" class="chan-option ${isAll ? 'is-active' : ''}" data-action="chan:__all__"><span class="chan-avatar" aria-hidden="true">MR</span><span><strong>${esc(t('app.allChannels'))}</strong><small>${esc(t('app.allChannelsMeta'))} (${list.length})</small></span><span class="chan-nets"></span></button>`
    : '';
  const optionsHtml = list.filter((x) => !q || `${x.nombre} ${x.tema}`.toLowerCase().includes(q)).map((x) => {
    const optAvatar = x.avatarProxyUrl
      ? `<span class="chan-avatar chan-avatar--photo" aria-hidden="true">${esc((x.nombre || '?').slice(0, 1).toUpperCase())}<img data-profile-image src="${esc(x.avatarProxyUrl)}" alt=""></span>`
      : `<span class="chan-avatar" aria-hidden="true">${esc((x.nombre || '?').slice(0, 1).toUpperCase())}</span>`;
    const nets = x.realBrand
      ? (x.accounts ?? []).map(a => platformLogo(a.platform, a.platform)).join('')
      : (x.id === 'demo' ? platformLogo('facebook', 'Facebook') + platformLogo('instagram', 'Instagram') : '');
    return `<button type="button" role="option" aria-selected="${x.id === S.channelId}" class="chan-option ${x.id === S.channelId ? 'is-active' : ''}" data-action="chan:${esc(x.id)}">${optAvatar}<span><strong>${esc(x.nombre)}</strong><small>${esc(x.realBrand ? x.tema : channelStatus(x) + ' · ' + x.tema)}</small></span><span class="chan-nets">${nets}</span></button>`;
  }).join('');
  channelOptions.innerHTML = (allOption + optionsHtml) || `<p class="hint">${esc(t('app.noChannelsFound'))}</p>`;
  const footer = document.getElementById('channelMenuFooter');
  if (footer) {
    footer.innerHTML = button(t('app.addChannelAction'), { accion: 'chan-add-new', variante: 'primary' }) +
      button(t('app.manageChannelsAction'), { accion: 'chan-manage' });
  }
}
channelButton.onclick = () => { S.channelMenuOpen = !S.channelMenuOpen; renderChannelPicker(); if (S.channelMenuOpen) channelSearch.focus(); };
channelSearch.addEventListener('input', () => { S.channelQuery = channelSearch.value; renderChannelPicker(); channelSearch.focus(); });
channelSearch.addEventListener('keydown', (e) => {
  const options = [...channelOptions.querySelectorAll('.chan-option')];
  if (e.key === 'Escape') { S.channelMenuOpen = false; renderChannelPicker(); channelButton.focus(); }
  if (e.key === 'ArrowDown' && options[0]) { e.preventDefault(); options[0].focus(); }
});
channelOptions.addEventListener('keydown', (e) => {
  const options = [...channelOptions.querySelectorAll('.chan-option')]; const i = options.indexOf(document.activeElement);
  if (e.key === 'Escape') { S.channelMenuOpen = false; renderChannelPicker(); channelButton.focus(); }
  if (e.key === 'ArrowDown') { e.preventDefault(); options[Math.min(options.length - 1, i + 1)]?.focus(); }
  if (e.key === 'ArrowUp') { e.preventDefault(); (i <= 0 ? channelSearch : options[i - 1]).focus(); }
});
document.addEventListener('click', (e) => { if (S.channelMenuOpen && !document.getElementById('channelPicker').contains(e.target)) { S.channelMenuOpen = false; renderChannelPicker(); } });
const current = () => { const h = location.hash.slice(1); return Object.hasOwn(V, h) ? h : 'dashboard'; }; // hasOwn: '#constructor' no es una ruta
let brainHandle = null;
let brainModule = null;
async function ensureBrain(canvas, activity) {
  if (!brainModule) brainModule = await import('./brain3d.js');
  if (!canvas?.isConnected || document.getElementById('brainCanvas') !== canvas) return;
  brainHandle = brainModule.initBrain(canvas, { activity });
}
function layoutAiLinks() {
  const stage = document.querySelector('.ai-stage');
  const svg = stage?.querySelector('.ai-links');
  const core = stage?.querySelector('.ai-core--brain');
  if (!stage || !svg || !core) return;
  const sr = stage.getBoundingClientRect(), cr = core.getBoundingClientRect();
  const coreC = { x: cr.left - sr.left + cr.width / 2, y: cr.top - sr.top + cr.height / 2 };
  svg.setAttribute('viewBox', `0 0 ${sr.width} ${sr.height}`);
  const edgePoint = (rect, toward) => {
    const cx = rect.left - sr.left + rect.width / 2, cy = rect.top - sr.top + rect.height / 2;
    const dx = toward.x - cx, dy = toward.y - cy;
    const scale = Math.min(Math.abs(dx) > 0 ? (rect.width / 2) / Math.abs(dx) : Infinity, Math.abs(dy) > 0 ? (rect.height / 2) / Math.abs(dy) : Infinity);
    return { x: cx + dx * scale, y: cy + dy * scale };
  };
  stage.querySelectorAll('[data-agent-node]').forEach((node) => {
    const id = node.dataset.agentNode;
    const nr = node.getBoundingClientRect();
    const nodeC = { x: nr.left - sr.left + nr.width / 2, y: nr.top - sr.top + nr.height / 2 };
    const start = edgePoint(nr, coreC), end = edgePoint(cr, nodeC);
    const bend = Math.max(40, Math.abs(end.x - start.x) * 0.42);
    const dir = end.x >= start.x ? 1 : -1;
    const d = `M ${start.x.toFixed(1)} ${start.y.toFixed(1)} C ${(start.x + bend * dir).toFixed(1)} ${start.y.toFixed(1)}, ${(end.x - bend * dir).toFixed(1)} ${end.y.toFixed(1)}, ${end.x.toFixed(1)} ${end.y.toFixed(1)}`;
    svg.querySelector(`[data-ai-link="${id}"]`)?.setAttribute('d', d);
    svg.querySelector(`[data-ai-pulse="${id}"] animateMotion`)?.setAttribute('path', d);
    const s = svg.querySelector(`[data-ai-endpoint-start="${id}"]`), e = svg.querySelector(`[data-ai-endpoint-end="${id}"]`);
    s?.setAttribute('cx', start.x.toFixed(1)); s?.setAttribute('cy', start.y.toFixed(1));
    e?.setAttribute('cx', end.x.toFixed(1)); e?.setAttribute('cy', end.y.toFixed(1));
  });
}
window.addEventListener('resize', () => { if (current() === 'ia') layoutAiLinks(); });
const WORKFLOW_ROUTES=new Set(['carga','reconocimiento','vista-previa','calendario','transferencias']);
const workflowGate={data:null,seq:0,busy:false};
const workflowReady=()=>workflowGate.data?.channelId===S.channelId&&workflowGate.data?.ready===true&&(!brandState.officialMode||brandState.brands.some(b=>b.id===S.channelId));
async function refreshWorkflowGate({force=false}={}){
 const id=S.channelId,seq=++workflowGate.seq;
 if(force){workflowGate.busy=true;}
 try{
  if(force){await updateConnectionMonitor({sweepNow:true,channelId:id});await refreshLocalAgents();}
  const data=await loadWorkflowReadiness(id);
  if(seq!==workflowGate.seq||id!==S.channelId)return false;
  const changed=JSON.stringify(workflowGate.data)!==JSON.stringify(data);
  workflowGate.data=data;workflowGate.busy=false;
  if(changed&&WORKFLOW_ROUTES.has(current())&&!S.busy&&!S.hashing&&!cs().autoSchedule?.busy){
   const cards=[...main.querySelectorAll('[data-publication-key]')];
   if(cards.length&&workflowReady()){
    for(const card of cards){const box=card.querySelector('.publication-networks');if(!box)continue;const holder=document.createElement('div');holder.innerHTML=networkChoices(card.dataset.publicationKey);const next=holder.firstElementChild;if(next&&box.outerHTML!==next.outerHTML)box.replaceWith(next);}
   }else{const focused=main.contains(document.activeElement)&&/^(INPUT|TEXTAREA|SELECT|VIDEO)$/.test(document.activeElement?.tagName??'');if(!focused&&![...main.querySelectorAll('video')].some(v=>!v.paused))render({background:true});}
  }
  return workflowReady();
 }catch{if(seq===workflowGate.seq){workflowGate.data=null;workflowGate.busy=false;}return false;}
}
function gateView(){
 const data=workflowGate.data;
 const items=[...(data?.social??[]),...(data?.ai??[])];
 return pageHead('Configura tus conexiones','Antes de continuar, conecta las cuentas reales del canal y prueba un modelo de IA.')+
 card('Requisitos obligatorios','<p>'+esc(workflowGate.busy?'Comprobando las conexiones…':'Necesitas al menos una red social verificada y una IA con modelo probado. Cada destino seleccionado debe estar conectado.')+'</p>'+
 '<div class="gate-grid">'+items.map(x=>'<div class="row between gate-item"><strong>'+esc(x.provider)+'</strong>'+badge(x.ready?'Verificado':x.reason==='pending_approval'?'Pendiente del proveedor':'Falta verificar',x.ready?'ok':'warn')+'</div>').join('')+'</div>'+
 '<div class="row">'+button('Conectar redes sociales',{accion:'go:redes',variante:'primary'})+button('Configurar IA',{accion:'go:ia'})+button('Comprobar conexiones',{accion:'gate-check',disabled:workflowGate.busy})+'</div><p class="hint">Inicia con PRUEBA_OFICIAL.bat. Se conservan las cuentas guardadas; no es necesario iniciar sesión otra vez si siguen válidas. Lectura no equivale a publicación.</p>');
}
function render({background=false}={}) {
  const r = current(), focusId = document.activeElement?.id;
  // Preserve unsent inputs across monitoring renders, only in the active DOM.
  const zernioDraft = r === 'redes' && !zernioState.busy ? document.getElementById('zernioApiKey')?.value : undefined;
  const zernioConsentDraft = r === 'redes' && !zernioState.busy ? document.getElementById('zernioTempConsent')?.checked : undefined;
  // Background checks only update the agent panel; preserve the brain canvas, dialogs, and unsent Muse Web drafts.
  if(background&&r==='ia'&&main.dataset.route===r){
    const panel=main.querySelector('[data-live-agent-panel]');
    if(panel){
      const draftIds=['museWebName','museWebEmail','museWebPlan','museWebModel','museWebPromo','museWebTestReply','museWorkspaceUrl'];
      const drafts=Object.fromEntries(draftIds.map(id=>[id,panel.querySelector('#'+id)?.value]));
      const checkedDraft=panel.querySelector('#museWebConfirmed')?.checked;
      const next=aiConnectionPanel();
      if(panel.__mrLastHtml!==next){
        panel.innerHTML=next;
        panel.__mrLastHtml=next;
        for(const [id,val] of Object.entries(drafts)){
          const el=panel.querySelector('#'+id);
          if(el&&val!==undefined&&!el.value)el.value=val;
        }
        const chk=panel.querySelector('#museWebConfirmed');
        if(chk&&checkedDraft!==undefined)chk.checked=checkedDraft;
        if(focusId)panel.querySelector('#'+focusId)?.focus();
      }
      patchRealAiStage();
      return;
    }
  }
  brainHandle?.destroy(); brainHandle = null;
  document.querySelectorAll('body > .chart-float').forEach((f) => f.remove());
  const nw = warnings().length;
  applyTopbarI18n();
  nav.innerHTML = ROUTES.map(([id, key]) => `<a href="#${id}" ${id === r ? 'aria-current="page"' : ''}><span class="nav-icon" aria-hidden="true">${ICONS[id] ?? ''}</span><span>${esc(t(key))}</span>${id === 'solicitudes' && nw ? `<span class="cnt">${nw}</span>` : ''}</a>`).join('');
  renderChannelPicker();
  localPreview.clear();
  inlineVideos.clear();
  clearCalendarUrls();
  main.dataset.route = r;
  main.innerHTML = V[r]();
  const livePanel=main.querySelector('[data-live-agent-panel]');if(livePanel)livePanel.__mrLastHtml=aiConnectionPanel();
  const zernioField = main.querySelector('#zernioApiKey');
  const zernioConsent = main.querySelector('#zernioTempConsent');
  if (zernioField && zernioDraft !== undefined) zernioField.value = zernioDraft;
  if (zernioConsent && zernioConsentDraft !== undefined) zernioConsent.checked = zernioConsentDraft;
  const profileDialog=main.querySelector('#localProfileDialog');if(profileDialog){profileDialog.showModal();profileDialog.addEventListener('cancel',e=>{e.preventDefault();if(!localChannels.busy){localChannels.open=null;render();}});}
  const accDialog=main.querySelector('#accountDialog');if(accDialog){accDialog.showModal();accDialog.addEventListener('cancel',e=>{e.preventDefault();if(!accountCheckBusy){accountCheckOpen=null;accountCheckMessage='';render();}});}
  const aiDialog=main.querySelector('#aiConnectionDialog');if(aiDialog){aiDialog.showModal();aiDialog.addEventListener('cancel',e=>{e.preventDefault();if(!aiLocal.busy){aiLocal.open=null;render();}});}
  for(const host of main.querySelectorAll('[data-inline-video]')){const v=cs().organized?.records[Number(host.dataset.inlineVideo)];const cover=v&&recordAt('cover:'+v.index);inlineVideos.mount(v?.file,host);}
  // Keep the page visible during status updates.
  main.classList.remove('view-enter');
  bindDrop();
  for(const d of main.querySelectorAll('details[data-open]'))d.addEventListener('toggle',()=>{const set=cs().autoSchedule?.open;if(set)d.open?set.add(d.dataset.open):set.delete(d.dataset.open);});
  bindSlideSort();
  bindTextCards();
  if (r === 'ia') { void ensureBrain(document.getElementById('brainCanvas'), (AI_PROVIDER_ORDER.some(id=>realAiStage(id).active)||Boolean(activeBrainJob())||brainAnalysisState.busy) ? 1 : 0); requestAnimationFrame(layoutAiLinks); }
  if (focusId) document.getElementById(focusId)?.focus(); // el re-render no debe robar el foco
}

// ---- Carga de carpetas ----
async function readDir(entry, path, out) {
  if (out.length > MAX_FILES) return;
  if (entry.isFile) { const file = await new Promise((ok, ko) => entry.file(ok, ko)); out.push({ file, path: path + file.name }); return; }
  if (!entry.isDirectory) return;
  const rd = entry.createReader();
  for (;;) { // readEntries devuelve por lotes: repetir hasta vacío
    const batch = await new Promise((ok, ko) => rd.readEntries(ok, ko));
    if (!batch.length || out.length > MAX_FILES) break;
    for (const e of batch) await readDir(e, path + entry.name + '/', out);
  }
}
async function filesFromDrop(dt) {
  const entries = [...(dt.items ?? [])].map((i) => i.webkitGetAsEntry?.()).filter(Boolean), out = [];
  if (entries.length) { for (const e of entries) await readDir(e, '', out); return out; } // recorre carpetas arrastradas
  return [...dt.files].map((file) => ({ file, path: file.name }));
}
async function checkSrts(rec, entries) {
  for (const e of entries) {
    const name = e.path.split('/').pop();
    if (!/\.srt$/i.test(name) || !e.file || e.file.size > SRT_MAX_BYTES) continue; // el tamaño ya se informa en el reconocedor
    let text; try { text = await e.file.text(); } catch { rec.issues.push({ nivel: 'error', codigo: 'SRT_ILEGIBLE', mensaje: `${name}: no se pudo leer.` }); continue; }
    for (const i of validateSrt(text).issues) rec.issues.push({ nivel: i.nivel, codigo: 'SRT_' + i.codigo, mensaje: `${name}: ${i.mensaje}` });
  }
  rec.ok = !rec.issues.some((i) => i.nivel === 'error');
}
const hk = (id, name) => `${id}:${name.normalize('NFC').toLowerCase()}`;
const leafKey = (n) => n.normalize('NFC').toLowerCase();
const releaseHandles = (id) => { for (const k of [...HANDLES.keys()]) if (k.startsWith(id + ':')) HANDLES.delete(k); };
/** SHA-256 de un File en un Web Worker (fuera del hilo principal); si no hay Worker, en el hilo principal por trozos. */
function hashFile(file, onProgress) {
  return new Promise((resolve, reject) => {
    const main = () => digestFile(file, { onProgress }).then(resolve, reject);
    let w; try { w = new Worker(new URL('./hash-worker.js', import.meta.url), { type: 'module' }); } catch { main(); return; }
    w.onmessage = (e) => {
      if (e.data.progress) { onProgress?.(...e.data.progress); return; }
      w.terminate(); if (e.data.digest) resolve(e.data.digest); else reject(new Error(e.data.error ?? 'hash'));
    };
    w.onerror = () => { w.terminate(); main(); };
    w.postMessage({ file });
  });
}
/** Huella SHA-256 de cada archivo publicable (contrato de Codex: MediaManifest.contentDigest). Sin handle (demo) → digest simulado. */
async function computeDigests(id, rec) {
  const items = [...rec.videos, ...(rec.carouselVideo ? [rec.carouselVideo] : []), ...rec.images];
  const total = items.length; let n = 0;
  for (const it of items) {
    if (!it.digest) {
      const file = HANDLES.get(hk(id, it.name));
      it.digest = file ? await hashFile(file, (x, y) => { const el = document.getElementById('process'); if (el) el.textContent = `Calculando huella ${n + 1}/${total} · ${Math.round((x / (y || 1)) * 100)}%`; }) : sha256Text('simulado:' + it.name);
      it.simulado = !file;
    }
    n++;
  }
  rec.imagesDigest = rec.images.length===10&&rec.images.every((i,n)=>i.order===n+1) ? carouselDigest(rec.images.map((i) => ({ order: i.order, digest: i.digest }))) : undefined;
  // Mantener referencias locales durante la sesión para revisar; no se guardan bytes.
}
/** Inspección ligera de cada MP4 (cabeceras y moov, en memoria). Sin archivo (demo) → simulado. Los avisos dicen qué destino se bloqueará. */
const mp4ProbeCache = new WeakMap();
async function probeVideos(rec, entries) {
  const files = new Map(entries.filter((e) => e.file).map((e) => [leafKey(e.path.split(/[\\/]/).pop()), e.file]));
  const vids = [...rec.videos, ...(rec.carouselVideo ? [rec.carouselVideo] : [])];
  for (const v of vids) {
    const f = files.get(leafKey(v.name));
    if(f&&!mp4ProbeCache.has(f))mp4ProbeCache.set(f,probeMp4(f));
    v.probe = f ? await mp4ProbeCache.get(f) : { simulado: true };
    if (v.probe.simulado) continue;
    for (const t of ['fb_reel', 'ig_reel']) {
      const r = checkProfile(v.probe, t);
      if (r.estado === 'violacion') rec.issues.push({ nivel: 'aviso', codigo: 'MP4_INCUMPLE', mensaje: `${v.name}: no cumple ${PROFILES[t].nombre} (${r.motivos[0]}). Ese destino quedará bloqueado.` });
      if (r.estado === 'no_verificable') rec.issues.push({ nivel: 'aviso', codigo: 'MP4_NO_VERIFICABLE', mensaje: `${v.name}: no se pudo verificar para ${PROFILES[t].nombre} (${r.motivos[0]}). Ese destino quedará en "requiere acción".` });
    }
  }
  if (vids.length && vids.every((v) => !v.probe.simulado)) rec.issues = rec.issues.filter((i) => i.codigo !== 'VERIF_PENDIENTE'); // ya se inspeccionaron
}
function collectCovers(id, rec) {
  const covers = new Map();
  for (const v of [...rec.videos, ...(rec.carouselVideo ? [rec.carouselVideo] : [])]) {
    const f = v.cover && HANDLES.get(hk(id, v.cover.name));
    if (f && f.size <= 20 * 1024 * 1024) covers.set(v.name, f);
  }
  const first = rec.images.find(i => i.order === 1);
  const f = first && HANDLES.get(hk(id, first.name));
  if (f && f.size <= 20 * 1024 * 1024) covers.set('001–010', f);
  return covers;
}
async function processBatch() {
  const id = S.channelId, c = cs(id);
  if (S.hashing || processBlockers({ rec: c.rec, paused: paused(id), channel: chan(), consent: c.consent }).length) return;
  const covers = collectCovers(id, c.rec);
  S.hashing = 'Calculando huella…'; render();
  try { await computeDigests(id, c.rec); }
  catch { c.rec.issues.push({ nivel: 'error', codigo: 'INVALID_DIGEST', mensaje: mensajeDe('INVALID_DIGEST') }); c.rec.ok = false; S.hashing = null; render(); return; }
  S.hashing = null;
  try {
    const ch = withServerAccounts(CHANNELS.find((x) => x.id === id));
    const local = buildPlan(c.rec, ch).filter(j=>supportedSelection(c,j));
    if(!local.length){S.apiError='Selecciona al menos un destino disponible.';render();return;}
    // El backend no conoce el MP4: lo que ya se bloqueó/pidió acción por el perfil del archivo se queda local y no se envía.
    const sendable = local.filter((j) => !j.bloqueoLocal);
    const response = sendable.length ? await submitSimulation(ch, sendable, c.rec, c.consent) : { jobs: [] };
    let k = 0;
    const authoritative = local.map((job) => {
      if (job.bloqueoLocal) return job;
      const r = response.jobs[k++];
      return { ...job, key: r.idempotencyKey ?? job.key, state: r.state, duplicate: r.duplicate,
        nota: r.blockers.map(mensajeDe).join(' · ') || 'Solo simulación; sin transferencia remota' };
    });
    c.jobs = schedule(authoritative, Date.now());
    CAL_COVERS.set(id, covers);
    S.apiError = null;
    await refreshServer(id);
    location.hash = 'transferencias';
  } catch (error) { S.apiError = mensajeDe(error.code); }
  render();
}
async function ingest(entries){
  const id=S.channelId,c=cs(id);if(S.busy||S.hashing)return;
  S.busy=true;render();
  try{
    const inventory=entries.slice(0,MAX_FILES),o=organizeContent(inventory);
    const rec=recognize(o.projected.map(e=>({name:e.path,size:e.file?.size??e.size??0})));
    if(entries.length>MAX_FILES)rec.issues.push({nivel:'error',codigo:'DEMASIADOS_ARCHIVOS',mensaje:'Máximo '+MAX_FILES+' archivos.'});
    for(const n of o.duplicates)rec.issues.push({nivel:'error',codigo:'DUPLICADO',mensaje:'Nombre duplicado: '+n});
    await checkSrts(rec,o.projected);await probeVideos(rec,o.projected);rec.ok=!rec.issues.some(i=>i.nivel==='error');
    releaseHandles(id);for(const e of o.projected)if(e.file)HANDLES.set(hk(id,e.path.split(/[\\/]/).pop()),e.file);
    c.inventory=inventory;c.organized=o;c.rec=rec;c.autoSchedule=null;c.consent=false;c.drafts=null;c.slideSelected=null;c.draftError='';
  }catch(e){c.draftError='No se pudo analizar la selección. Revisa los archivos.';}
  finally{S.busy=false;render();}
}
function appendLocalFiles(entries){
  if(S.busy||S.hashing)return;
  const old=cs().inventory.slice();
  for(const e of entries){const i=old.findIndex(x=>x.path===e.path&&x.role===e.role);if(i>=0)old[i]={...old[i],...e};else old.push(e);}
  return ingest(old);
}
function bindDrop(){
  const inputs={pickVideos:'video',pickCovers:'cover',pickSlides:'slide',pickCarouselVideo:'carousel-video',pickCarouselCover:'carousel-cover',pickSrts:'srt',pickScripts:'text',pickFiles:'mixed'};
  for(const [id,role] of Object.entries(inputs)){const el=document.getElementById(id);if(el)el.onchange=()=>appendLocalFiles([...el.files].map(file=>({file,path:file.name,role})));}
  const f=document.getElementById('folder');if(f)f.onchange=()=>{cs().platforms.clear();return ingest([...f.files].map(file=>({file,path:file.webkitRelativePath||file.name})));};
  const d=document.getElementById('drop');if(d){d.ondragover=e=>{e.preventDefault();d.classList.add('over');};d.ondragleave=()=>d.classList.remove('over');d.ondrop=async e=>{e.preventDefault();d.classList.remove('over');appendLocalFiles(await filesFromDrop(e.dataTransfer));};}
}
async function showAsset(index){
  const c=cs(),r=c.organized?.records[Number(index)],host=document.getElementById('assetPreviewHost');if(!r?.file||!host)return;
  localPreview.clear();
  if(r.kind==='srt'||r.kind==='text'){if(r.file.size>200*1024){host.textContent='Archivo de texto demasiado grande para vista rápida.';return;}try{const pre=document.createElement('pre');pre.className='local-text-preview';pre.textContent=await r.file.text();if(cs()===c&&host.isConnected)host.replaceChildren(pre);}catch{host.textContent='No se pudo leer el archivo.';}}
  else if(!localPreview.show(r.file,host))host.textContent='No se pudo abrir este archivo.';
  host.scrollIntoView({block:'nearest'});
}
function schedulePieces(c){
 const o=c.organized;if(!o)return [];
 const pieces=o.videos.map(v=>{const key=String(v.index);return {key,label:v.original,format:'video',musicOnly:Boolean(c.musicOnly?.has(key)),hasMedia:!!v.file,networks:chosenNetworks(c,key),profileBlocks:['facebook','instagram'].filter(n=>{const r=v.slot==='carousel-video'?c.rec?.carouselVideo:c.rec?.videos.find(x=>x.name===v.logical);return r?.probe&&!r.probe.simulado&&checkProfile(r.probe,n==='facebook'?'fb_reel':'ig_reel').estado==='violacion';})};});
 const slides=o.records.filter(r=>r.slot.startsWith('slide:')).sort((a,b)=>+a.slot.split(':')[1]-+b.slot.split(':')[1]);
 if(slides.length)pieces.push({key:'slides',label:t('upload.stepCarousel'),format:'photos',musicOnly:false,hasMedia:slides.every(x=>!!x.file),slideCount:slides.length,slideGap:slides.some((r,i)=>+r.slot.split(':')[1]!==i+1),networks:chosenNetworks(c,'slides')});
 return pieces;
}
const storage=()=>{try{return globalThis.localStorage;}catch{return null;}};
const H23={format:(d)=>F.h23.format(d)}; // valor de <input type=time> en la zona horaria activa
const randomId=()=>[...crypto.getRandomValues(new Uint8Array(16))].map(b=>b.toString(16).padStart(2,'0')).join('');
function draftCard(c){
 const store=storage(),d=store&&loadDraft(store,S.channelId);if(!d)return '';
 if(d.outdated)return card('Borrador guardado','<p class="hint">Este borrador es de una versión sin huellas SHA-256 y no se puede verificar. Elimínalo y revisa el lote de nuevo.</p><div class="row">'+button('Eliminar borrador',{accion:'draft-delete'})+'</div>');
 const msg=c.draftMessage||(c.pendingDraft?'Borrador verificado: revisa y aprueba el lote en Carga de contenido.':c.organized?'Se comprobará la huella SHA-256 de cada original antes de recuperarlo.':'Para recuperarlo, vuelve a seleccionar en Carga de contenido los mismos archivos originales (no se guardaron copias).');
 return card('Borrador guardado','<p>'+esc('Día '+d.date+' · '+d.pieces.length+' piezas · guardado '+F.full.format(Date.parse(d.savedAt)))+'</p><p class="hint" role="status">'+esc(msg)+'</p><div class="row">'+button('Recuperar borrador',{accion:'draft-restore',variante:'primary',disabled:!c.organized||!!c.pendingDraft||c.draftBusy})+button('Cargar originales',{accion:'go:carga'})+button('Eliminar borrador',{accion:'draft-delete'})+'</div>');
}
async function restoreDraft(){
 const id=S.channelId,c=cs(),store=storage(),d=store&&loadDraft(store,id);
 if(!d||d.outdated||!c.organized||c.draftBusy)return;
 c.draftBusy=true;c.draftMessage='Comprobando huellas…';render();
 try{
  const identities=await buildIdentities(c.organized.records,hashFile);
  if(S.channelId!==id)return;
  const link=relinkDraft(d,identities);
  if(!link.complete){const part=(label,list)=>list.length?label+': '+list.slice(0,5).join(', ')+'. ':'';c.draftMessage='No coincide con el borrador. '+part('Faltan',link.missing)+part('Cambió el contenido asociado de',link.changed)+part('Sobran',link.extra);return;}
  const maps=restoreMaps(d,identities);
  c.platforms=maps.platforms;c.pendingDraft={draft:d,identities,...maps};c.autoSchedule=null;c.consent=false;c.draftMessage='';c.step=5;location.hash='carga';
 }catch{c.draftMessage='No se pudieron calcular las huellas de los originales.';}
 finally{c.draftBusy=false;render();}
}
function newSchedule(c){
 const p=c.pendingDraft,tzName=activeTimezone(),edLang=activeEditorialLanguage();
 return {date:p&&validDate(p.draft.date,Date.now(),tzName)?p.draft.date:limaDate(Date.now(),1,tzName),rows:[],busy:false,aiAuthorized:null,message:'',connections:[],
  copies:new Map(p?.copies??[]),edits:new Map([...(p?.edits??[])].map(([k,v])=>[k,{...v}])),failures:new Map(),excludedPieces:new Set(),open:new Set(),fromDraft:!!p,fresh:false,reuse:false,
  copyLength:'balanced',scheduleMode:'ai',targetLanguage:edLang,playlists:[],
  identities:p?.identities??null,availability:{enabled:false,platforms:[]},destinations:[],planned:new Map(),accepted:false,batchId:null,budget:{maxUsd:null},ledger:null,
  yt:{visibility:'',audience:'',synthetic:'',paidPromo:'',playlistId:''},remote:new Map(),hours:{basis:'provisional',hours:[],samples:0},abort:null};
}
async function startAutoSchedule(){
 const id=S.channelId,c=cs();if(!await refreshWorkflowGate()||S.channelId!==id||!workflowReady()){if(S.channelId===id){c.draftError='Para iniciar el análisis, verifica al menos una IA y las redes del canal. Puedes seguir cargando y revisando archivos.';render();}return;}
 if(schedulePieces(c).some(p=>p.networks.some(n=>!workflowGate.data.social.some(s=>s.provider===n&&s.ready)))){c.draftError='Hay destinos sin conexión verificada. Revísalos antes de continuar.';render();return;}if(!c.consent||S.busy||S.hashing||c.draftBusy||batchBlockers(c.rec,schedulePieces(c)).length)return;
 // Los destinos aprobados quedan fijados: si luego una red pierde su conexión, se muestra excluida; nunca desaparece del lote.
 for(const p of schedulePieces(c))c.platforms.set(p.key,[...p.networks]);
 c.autoSchedule=newSchedule(c);c.pendingDraft=null;
 location.hash='calendario';void prepareAutoSchedule(c);
}
/** Cambiar de día recalcula horarios sin volver a llamar a la IA: las horas puestas a mano se descartan; los textos se conservan. */
function setScheduleDate(c,date){
 const s=c.autoSchedule,tzName=activeTimezone();if(!s||s.abort||s.remote.size||!validDate(date,Date.now(),tzName)||s.date===date)return;
 s.date=date;s.accepted=false;
 for(const [k,e] of [...s.edits]){delete e.time;if(!Object.keys(e).length)s.edits.delete(k);}
 s.rows=buildSchedule({pieces:schedulePieces(c),date,connections:s.connections,occupied:s.context?.reservations?.items??[],preferred:{youtube:s.hours.hours},allowYoutubeCommunity:true,timeZone:tzName});
 s.dateMessage=t('schedule.timezoneActive')+': '+tzName+' · '+date;render();
}
const recordFor=(c,slot)=>c.organized.records.find(x=>x.slot===slot&&x.file);
function probeFor(c,key){
 const v=c.organized.videos.find(x=>String(x.index)===key);if(!v)return null;
 const r=v.slot==='carousel-video'?c.rec?.carouselVideo:c.rec?.videos.find(x=>x.name===v.logical);
 return r?.probe?.verificable?r.probe:null;
}
/** Strict waterfall priority: valid script > original SRT > translated SRT (vi/en/es). */
async function pieceText(c,piece){
 const read=async slot=>{const r=recordFor(c,slot);return r&&r.file.size<=200*1024?await r.file.text():'';};
 const scriptTxt=(await read('script:'+piece.key)).trim();
 if(scriptTxt)return scriptTxt;
 const isCarouselVideo=c.organized.videos.some(v=>String(v.index)===piece.key&&v.slot==='carousel-video');
 if(isCarouselVideo){const csTxt=(await read('script:slides')).trim();if(csTxt)return csTxt;}
 let parts=[subtitleText(await read('es:'+piece.key)),subtitleText(await read('en:'+piece.key)),subtitleText(await read('vi:'+piece.key))].filter(Boolean);
 return parts.join(' ').trim();
}
/** Muestras visuales en memoria: fotogramas del video y portada, o las láminas del carrusel. */
async function pieceImages(c,piece){
 if(piece.format==='photos'){
  const slides=c.organized.records.filter(r=>r.file&&r.slot.startsWith('slide:')).sort((a,b)=>+a.slot.split(':')[1]-+b.slot.split(':')[1]).slice(0,10);
  return (await Promise.all(slides.map(r=>sampleImage(r.file)))).filter(Boolean);
 }
 const video=c.organized.videos.find(x=>String(x.index)===piece.key)?.file,cover=recordFor(c,'cover:'+piece.key)?.file;
 const frames=video?await sampleVideo(video):[];
 const extra=cover?await sampleImage(cover):null;
 return extra?[...frames,extra]:frames;
}
function pieceContext(c,s,piece){
 const probe=probeFor(c,piece.key),out=[];
 if(piece.format==='photos')out.push('Formato: carrusel de '+piece.slideCount+' imágenes.');
 if(probe)out.push('Duración '+Math.round(probe.durationMs/1000)+' s, '+probe.width+'x'+probe.height+'.');
 const a=s.context?.analytics;
 if(piece.networks.includes('youtube')&&a?.status==='verified'&&a.rows.length)out.push('Dato oficial de YouTube (diario, no horario): promedio '+Math.round(a.rows.reduce((n,x)=>n+x.views,0)/a.rows.length)+' vistas por día en '+a.rows.length+' días.');
 return out.join(' ');
}
async function prepareAutoSchedule(c){
 const s=c.autoSchedule,id=S.channelId,tzName=activeTimezone(),edLang=s?.targetLanguage||activeEditorialLanguage();
 if(!s||s.busy||!validDate(s.date,Date.now(),tzName))return;
 s.targetLanguage=edLang;
 const reuse=(s.fromDraft||s.reuse)&&!s.fresh;
 s.busy=true;s.accepted=false;s.message=t('common.loading');if(!s.rows.length)s.rows=buildSchedule({pieces:schedulePieces(c),date:s.date,connections:s.connections,allowYoutubeCommunity:true,timeZone:tzName});render();
 const active=()=>c.autoSchedule===s&&S.channelId===id;
 try{
  const pieces=schedulePieces(c);
  if(!await refreshWorkflowGate()||!active())throw Error('WORKFLOW_CONNECTIONS_REQUIRED');
  try{const overview=await loadConnectionsOverview(id);s.connections=overview.connections??[];}catch{s.connections=[];}
  s.context=pieces.some(p=>p.networks.includes('youtube'))?await loadScheduleContext(id).catch(()=>null):null;
  if(pieces.some(p=>p.networks.includes('youtube'))){loadYoutubePlaylists(id).then(r=>{if(active()&&Array.isArray(r?.playlists))s.playlists=r.playlists;}).catch(()=>{});}
  s.hours=hourPreference(s.context?.history?.samples??[],Date.now(),tzName);
  s.rows=buildSchedule({pieces,date:s.date,connections:s.connections,occupied:s.context?.reservations?.items??[],preferred:{youtube:s.hours.hours},allowYoutubeCommunity:true,timeZone:tzName});
  if(active()){s.message='SHA-256…';render();}
  s.identities??=await buildIdentities(c.organized.records,hashFile);
  s.batchId='b-'+sha256Text([id,...[...s.identities.values()].map(x=>x.pieceId).sort()].join('\n')).slice(0,40);
  await refreshDestinations(s,id);
  if(!s.planned.size)s.planned=new Map(s.destinations.filter(d=>d.officialAccountId).map(d=>[d.network,d.officialAccountId]));
  if(!active())return;
  if(reuse&&s.copies.size){s.message=t('schedule.provisionalNote');return;}
  const localAgentStatus=await loadLocalAgentsStatus().catch(()=>null);
  if(localAgentStatus)applyLocalAgentStatus(localAgentStatus);
  const connected=n=>workflowGate.data.social.some(x=>x.provider===n&&x.ready);
  const wanted=pieces.filter(p=>!s.excludedPieces?.has(p.key)).map(p=>({...p,networks:p.networks.filter(connected)})).filter(p=>p.networks.length);
  if(brandState.officialMode||localAgentStatus?.officialMode){
   const agentsMap=localAgentStatus?.agents??{};
   const readyProviders=AI_PROVIDER_ORDER.filter(p=>agentsMap[p]?.status==='ON');
   if(!readyProviders.length){
    s.message=t('brain.pausedDefault');return;
   }
   const missingProviders=AI_PROVIDER_ORDER.filter(p=>agentsMap[p]?.status!=='ON');
   const allowPartial=true;
   if(active()){s.message=t('common.analyzing')+' ('+wanted.length+')…';render();}
   const batchPieces=await Promise.all(wanted.map(async piece=>{
    const readRec=async slot=>{const r=recordFor(c,slot+':'+piece.key);return r?.file&&r.file.size<=200*1024?await r.file.text():'';};
    const [esSrt,enSrt,viSrt,scriptTxt]=await Promise.all([readRec('es'),readRec('en'),readRec('vi'),readRec('script')]);
    const fallbackText=await pieceText(c,piece);
    const source=[scriptTxt||fallbackText,s.sourceNotes?.get(piece.key)].filter(Boolean).join('\n').trim();
    const hasScriptOrSrt=Boolean(source||subtitleText(esSrt)||subtitleText(enSrt)||subtitleText(viSrt));
    const probe=probeFor(c,piece.key);
    let images=[];let audio=null;
    if(!hasScriptOrSrt){
     images=await pieceImages(c,piece).catch(()=>[]);
     if(piece.format!=='photos'){
      const vFile=c.organized.videos.find(x=>String(x.index)===piece.key)?.file;
      if(vFile)audio=await extractAudio(vFile).catch(()=>null);
     }
    }
    const slideNames=piece.format==='photos'?c.organized.records.filter(r=>r.slot.startsWith('slide:')).map(r=>r.original):[];
    s.failures.delete(piece.key);
    const framesSlice=images.slice(0,3);
    const audioSec=audio?.seconds??audio?.durationSec??null;
    return {
     id:piece.key,
     label:piece.label,
     format:piece.format==='photos'?'carousel':piece.format,
     musicOnly:Boolean(piece.musicOnly),
     networks:piece.networks,
     script:source,
     subtitlesEs:esSrt,
     subtitlesEn:enSrt,
     subtitlesVi:viSrt,
     slideCount:piece.slideCount||slideNames.length,
     mediaInspection:{
      sourceKind:piece.format==='photos'?'carousel':'video',
      slideNames,
      probe:probe?{durationMs:probe.durationMs,width:probe.width,height:probe.height}:null,
      hasAudio:Boolean(audio?.data),
      audioDurationSec:audioSec,
      visualFramesCount:images.length,
      ...(framesSlice.length?{frames:framesSlice,images:framesSlice}:{}),
      ...(audio?.data?{audio:audio.data}:{})
     },
     ...(framesSlice.length?{images:framesSlice}:{}),
     ...(audio?.data?{audio:audio.data}:{})
    };
   }));
   s.sourceMessage=missingProviders.length
    ?`${t('brain.resilientPartial')} (${readyProviders.length}/4: ${readyProviders.map(p=>aiPortals[p]?.name??p).join(', ')})`
    :`${t('brain.fullCollective')} (4/4): Gemini → Muse MCP → GPT → Claude`;
   if(!batchPieces.length){s.message=t('schedule.eligibleCount',{count:0});return;}
   const started=await runEditorialBatchAction({
    action:'start',
    channelId:id,
    confirmed:true,
    targetLanguage:edLang,
    operatorTimezone:tzName,
    allowPartialAgents:allowPartial,
    partialConsentConfirmed:allowPartial,
    forceRegenerate:false,
    copyLength:s.copyLength||'balanced',
    shareChannelResearch:true,
    concurrency:3,
    pieces:batchPieces,
    scheduleContext:{date:s.date,timeZone:tzName,history:s.context?.history,reservations:s.context?.reservations}
   });
   editorialBatch.active=started.batch??null;
   editorialBatch.notifications=started.notifications??[];
   if(editorialBatch.active){
    syncBatchCopiesToSchedule(editorialBatch.active);
    if(editorialBatch.active.status==='running'||editorialBatch.active.status==='awaiting_muse_batch')scheduleBatchPoll(editorialBatch.active.batchId);
   }
   s.message=editorialBatch.active?.message||t('schedule.batchMonitorTitle');
   return;
  }
  s.message=t('common.unavailable');return;
  const ready=await localAiConnection({action:'status'}).catch(()=>({connections:[]}));
  s.budget.maxUsd??=ready.budget?.defaultMaxUsd??0.5;
  const canTranscribe=(ready.transcription??[]).length>0;
  const tested=(ready.connections??[]).filter(x=>x.testedModel);
  if(!tested.length){s.message='Horarios provisionales. IA editorial no ejecutada: no hay agentes locales verificados ni modelo probado.';return;}
  if(s.aiAuthorized===null)s.aiAuthorized=confirm('Autorizar el análisis y la redacción de este lote ('+wanted.length+' piezas) con: '+tested.map(x=>x.provider).join(', ')+'.\n\nSe enviarán al proveedor: hasta 3 fotogramas reducidos y la portada de cada video, las láminas reducidas del carrusel, hasta 1600 caracteres de guion/subtítulos'+(canTranscribe?', y el audio (máx. 5 min) de los videos que no tengan subtítulos ni guion, para transcribirlo':'')+'. No se envían los archivos completos. El proveedor puede procesar o retener lo enviado según sus condiciones.\n\nTope: '+(wanted.length*2)+' llamadas y US$ '+s.budget.maxUsd.toFixed(2)+' estimados (hasta 2048 tokens de salida por llamada). Puede generar cargos. ¿Continuar?');
  if(!s.aiAuthorized){s.message='Horarios provisionales. IA editorial no ejecutada: no autorizaste el envío.';return;}
  let done=0,stopped=null;
  for(const piece of wanted){
   if(!active())return;
   if(stopped){s.failures.set(piece.key,stopped);continue;}
   s.message='Analizando '+(++done)+' de '+wanted.length+': '+piece.label+'…';render();
   let text=await pieceText(c,piece),audio=text?'text':'none';
   const images=await pieceImages(c,piece);
   if(!text&&piece.format==='video'){
    const video=c.organized.videos.find(x=>String(x.index)===piece.key)?.file,track=video?await extractAudio(video):null;
    if(!track)audio='none';
    else if(!canTranscribe)audio='no_provider';
    else{
     const t=await localAiConnection({action:'transcribe',channelId:id,confirmed:true,batchId:s.batchId,budget:{maxCalls:wanted.length*3,maxUsd:s.budget.maxUsd},audio:track.data});
     s.ledger=t.ledger??s.ledger;
     if(t.status==='ready'&&t.text){text=t.text;audio='transcribed';}else audio=t.code??'no_speech';
     if(t.ledger?.halted){stopped='PREVIOUS_INFERENCE_UNCERTAIN';s.failures.set(piece.key,stopped);continue;}
    }
   }
   if(!text&&!images.length){s.failures.set(piece.key,'SIN_FUENTE');continue;}
   const result=await localAiConnection({action:'prepare',channelId:id,confirmed:true,batchId:s.batchId,budget:{maxCalls:wanted.length*3,maxUsd:s.budget.maxUsd},
    pieces:[{id:piece.key,source:[pieceContext(c,s,piece),(audio==='transcribed'?'Transcripción automática del audio: ':'')+text].filter(Boolean).join(' ').slice(0,1600),networks:piece.networks,...(images.length?{images}:{})}],maxCalls:2,...(s.fresh?{regenerate:true}:{})});
   s.ledger=result.ledger??s.ledger;
   for(const r of result.results??[]){
    if(r.status==='ready'){s.failures.delete(r.id);for(const copy of r.copies)s.copies.set(r.id+'-'+copy.network,{...copy,provider:r.provider,visualFrames:r.visualFrames??0,hadText:!!text,audio,selection:r.selection});}
    else s.failures.set(r.id,r.code??'AI_FAILED');
   }
   if(result.ledger?.halted)stopped='PREVIOUS_INFERENCE_UNCERTAIN';
  }
  const why=[...new Set(s.failures.values())].map(failureText).join(' ');
  s.message=(s.copies.size?'IA oficial preparó textos para '+s.copies.size+' destinos. ':'La IA no preparó ningún texto. ')+why;
 }catch(e){s.message='No se completó el análisis: '+(e.message||mensajeDe(e.code))+(e.code?' ('+e.code+')':'')+'. No se confirma publicación.';}
 finally{s.busy=false;s.fresh=false;s.reuse=false;if(active())render();}
}
const AI_FAILURES={EDITORIAL_SOURCE_REQUIRED:'Falta guion, subtítulos o descripción real de esta pieza. Completa su descripción y pulsa Generar contenido.',NO_VISION_PROVIDER:'Ningún modelo probado admite imágenes y no hay texto: prueba un modelo con visión.',AI_BUDGET_REQUIRED:'Falta presupuesto o consentimiento para usar la IA.',SIN_FUENTE:'Sin texto y sin fotogramas que este navegador pueda leer: adjunta un guion o un video decodificable y pulsa Regenerar.',BUDGET_EXHAUSTED:'Se alcanzó el presupuesto autorizado; súbelo y pulsa Regenerar.',QUOTA_EXHAUSTED:'El proveedor de IA agotó su cuota. No se generaron respuestas alternativas.',INVALID_COPY_RESPONSE:'La IA respondió con un formato no válido; requiere revisión.',INFERENCE_UNCERTAIN:'No se sabe si la llamada a la IA terminó; se detiene el lote para no duplicar cargos.',PREVIOUS_INFERENCE_UNCERTAIN:'Se detuvo el lote tras una llamada incierta para evitar cargos duplicados.',NO_ELIGIBLE_PROVIDER:'No quedó ningún proveedor de IA disponible.',PROVIDER_AUTH_FAILED:'La clave de un proveedor de IA ya no es válida.',PROVIDER_REQUEST_FAILED:'El proveedor rechazó la solicitud (el modelo probado puede no admitir imágenes).'};
const failureText=code=>AI_FAILURES[code]??'La IA no pudo preparar este texto ('+code+').';
async function refreshDestinations(s,id){
 s.availability=await loadPublishingAvailability().catch(()=>({enabled:false,platforms:[]}));
 try{const overview=await loadConnectionsOverview(id);s.connections=overview.connections??[];}catch{s.connections=[];}
 try{s.zernio=await loadZernioStatus();}catch{s.zernio=null;}
 s.destinations=officialDestinations({availability:s.availability,connections:s.connections,zernio:s.zernio,realBrand:brandState.brands.some(b=>b.id===id)});
}
/** Originales de cada pieza para el motor: MP4, portada, SRT ES/EN y láminas ordenadas del carrusel. */
function officialFiles(c){
 const out=new Map();
 for(const v of c.organized.videos){const key=String(v.index);out.set(key,{media:v.file,cover:recordFor(c,'cover:'+key)?.file,es:recordFor(c,'es:'+key)?.file,en:recordFor(c,'en:'+key)?.file,vi:recordFor(c,'vi:'+key)?.file,musicOnly:Boolean(c.musicOnly?.has(key))});}
 const slides=(c.organized?.records??[]).filter(r=>r.file&&r.slot.startsWith('slide:')).sort((a,b)=>+a.slot.split(':')[1]-+b.slot.split(':')[1]).map(r=>r.file);
 if(slides.length)out.set('slides',{slides});
 return out;
}
function editedRows(s){
 const c=cs(),files=officialFiles(c),tzName=activeTimezone();
 const rowsWithExcluded=s.rows.map(r=>s.excludedPieces?.has(r.key)?{...r,excluded:true}:r);
 const rows=applyEdits(rowsWithExcluded,s.edits,s.date,tzName);
 const conflicts=findConflicts(rows,{occupied:s.context?.reservations?.items??[],date:s.date,timeZone:tzName});
 const classified=classifyRows({rows,copies:s.copies,edits:s.edits,conflicts,destinations:s.destinations,identities:s.identities??new Map(),planned:s.planned,
  requirement:(r,copy)=>platformRequirement({row:r,copy,options:s.yt,files:files.get(r.key),zernio:s.zernio})});
 // Lo que ya tiene evidencia oficial o confirmación asistida no se vuelve a enviar.
 for(const x of classified){
  const done=s.remote.get(x.id);
  if(done&&CONFIRMED.has(done.state)){x.category='confirmed';x.reason='Confirmado por la plataforma: '+done.state;}
  else if(done&&ASSISTED_STATES.has(done.state)){x.category='assisted';x.reason=done.state==='manual_confirmed'?'Confirmado manualmente por el propietario (YT-02).':'Pendiente de publicación manual en YouTube Studio Comunidad (YT-02).';}
 }
 return {rows,conflicts,classified,gate:executionGate({classified,publishEngine:s.availability.enabled===true,accepted:s.accepted,busy:s.busy})};
}
async function approveSchedule(onlyRowId=null){
 const id=S.channelId,c=cs(),s=c.autoSchedule;if(!s||s.busy)return;
 const before=editedRows(s);
 const chosen=onlyRowId?before.classified.filter(x=>x.id===onlyRowId&&x.category==='ready'):before.gate.eligible;
 if(!onlyRowId&&!before.gate.enabled)return;
 if(!chosen.length){s.message='Ese destino aún no cumple todos los requisitos para programarse.';render();return;}
 if(!ownerAuthState.status?.unlocked){await refreshOwnerAuthStatus();}
 if(!ownerAuthState.status?.unlocked){
  s.message='Desbloquea primero tu sesión de propietario en el panel "Autorización de publicación" (debajo del resumen) antes de aprobar.';
  render();
  document.getElementById('scheduleOwnerKey')?.focus();
  return;
 }
 const count=chosen.length;
 const netLabels=[...new Set(chosen.map(x=>x.row.network))].join(', ');
 if(!confirm('Se enviarán '+count+' destino(s) aprobado(s) ('+netLabels+') para programarse oficialmente en las plataformas seleccionadas. ¿Confirmar envío real?'))return;
 s.busy=true;s.abort=new AbortController();s.message='Revalidando cuenta, permisos y archivos…';render();
 try{
  await refreshWorkflowGate();
  if(S.channelId!==id||!workflowGate.data?.social?.some(x=>x.ready))throw Error('WORKFLOW_CONNECTIONS_REQUIRED');
  await refreshDestinations(s,id);
  if(c.autoSchedule!==s||S.channelId!==id)return;
  s.busy=false;
  const now=editedRows(s);
  const nowChosen=onlyRowId?now.classified.filter(x=>x.id===onlyRowId&&x.category==='ready'):now.gate.eligible;
  if((!onlyRowId&&!now.gate.enabled)||nowChosen.map(x=>x.id).join()!==chosen.map(x=>x.id).join()){s.accepted=false;s.message='Cambió una cuenta, un permiso o un horario desde tu revisión. Revisa los destinos y vuelve a confirmar.';return;}
  s.busy=true;
  const files=officialFiles(c);
  const targets=buildOfficialRows({eligible:nowChosen,copyOf:rowId=>effectiveCopy(rowId,s.copies,s.edits),destinations:s.destinations,identities:s.identities,options:s.yt,files,availability:s.availability});
  const api={approve:approveOfficialBatch,reconcileTransfer:reconcileOfficialTransfer,captions:scheduleOfficialCaptions,schedule:scheduleVerifiedOfficial,reconcileRemote:reconcileOfficialRemote,executeHybridItem,executeHybridStream,initHybridStream,uploadHybridStreamAsset,executeHybridStreamSession,
   transfer:a=>transferOfficialMedia({...a,onProgress:(sent,total)=>{s.message='Transfiriendo '+Math.round(sent/(total||1)*100)+' %…';render();}})};
  const {results}=await runOfficialPublication(api,{brandId:id,targets,files,signal:s.abort.signal,onStep:(n,total,st,t)=>{s.message='Publicación '+n+' de '+total+(t?' ('+t.row.network+')':'')+'…';render();}});
  for(const [rowId,r] of results)s.remote.set(rowId,r);
  const vals=[...results.values()];
  const ok=vals.filter(r=>CONFIRMED.has(r.state)).length;
  const assisted=vals.filter(r=>ASSISTED_STATES.has(r.state)).length;
  const review=results.size-ok-assisted;
  if(!onlyRowId)s.accepted=false;
  s.message=ok+' confirmados por API oficial'+(assisted?'; '+assisted+' asistidos pendientes de confirmación manual (YouTube Comunidad)':'')+(review?'; '+review+' requieren revisión antes de repetir: '+[...new Set(vals.filter(r=>!CONFIRMED.has(r.state)&&!ASSISTED_STATES.has(r.state)).map(r=>r.code??r.state))].map(mensajeDe).join(' '):'')+'.';
 }catch(e){s.message='No se envió el lote: '+mensajeDe(e.code??e.message);}
 finally{s.busy=false;s.abort=null;render();}
}
async function confirmAssistedRow(rowId){
 const id=S.channelId,c=cs(),s=c.autoSchedule;if(!s)return;
 const done=s.remote.get(rowId);if(!done||done.state!=='assisted_manual_pending')return;
 const manualUrl=prompt('Pega la URL de la publicación de YouTube Comunidad (opcional) para registrar tu confirmación manual:')||'';
 try{
  const res=await confirmHybridAssisted({brandId:id,id:done.publicationId??rowId,manualUrl:manualUrl.trim()||null});
  s.remote.set(rowId,{...done,state:res.job?.state??'manual_confirmed',evidenceSource:'owner_manual_confirmation'});
  s.message='Confirmación manual registrada para '+rowId+' (evidencia: owner_manual_confirmation).';
 }catch(e){s.message='No se pudo registrar la confirmación manual: '+mensajeDe(e.code??e.message);}
 render();
}
function editorialBlock(s,r,entry,locked=false){
 const copy=effectiveCopy(r.id,s.copies,s.edits),edit=s.edits.get(r.id)??{},failure=s.failures.get(r.key);
 const list=v=>Array.isArray(v)?v.join(', '):v;
 const extras=[['category','Categoría'],...EDITORIAL_FIELDS].map(([k,label])=>'<dt>'+esc(label)+'</dt><dd>'+esc(copy?.[k]?list(copy[k]):'No entregado')+'</dd>').join('');
 const field=(name,label,value,type)=>'<label>'+esc(label)+(type==='area'?'<textarea id="ed-'+esc(r.id)+'-'+name+'" data-edit="'+esc(r.id)+'|'+name+'" rows="3" maxlength="2200">'+esc(value)+'</textarea>':'<input id="ed-'+esc(r.id)+'-'+name+'" data-edit="'+esc(r.id)+'|'+name+'" type="'+type+'" value="'+esc(value)+'" maxlength="200">')+'</label>';
 const sound={transcribed:'audio transcrito automáticamente',text:'basado en guion o SRT',none:'análisis visual automático (sin audio)',no_provider:'sin transcripción automática'}[copy?.audio]??(copy?.audio?'audio: '+copy.audio:'');
 const evidence=copy?.provider?[copy.visualFrames?'Analizó '+copy.visualFrames+' fotogramas/láminas':'Sin fotogramas',sound].filter(Boolean).join(' · '):'';
 const approveOneBtn=entry.category==='ready'&&!locked&&!s.busy?'<div class="row">'+button('Aprobar plataforma',{accion:'schedule-approve-one:'+r.id,variante:'secondary'})+'</div>':'';
 return '<h4>'+esc(copy?.title??(r.incompatible?'Destino excluido':'Título pendiente de IA'))+'</h4><p class="schedule-copy">'+esc(copy?.description??(r.incompatible?r.blockers.join(' · '):'Descripción pendiente de preparación editorial.'))+'</p>'+(copy?.hashtags?.length?'<p class="schedule-tags">'+esc(copy.hashtags.join(' '))+'</p>':'')+
 (entry.reason?'<p class="hint'+(entry.category==='conflict'?' schedule-conflict':'')+'">'+esc(entry.reason)+'</p>':'')+
 (failure&&!copy?'<p class="hint">'+esc(failureText(failure))+'</p>':'')+
 (evidence?'<p class="hint schedule-evidence">'+esc(evidence)+'</p>':'')+
 approveOneBtn+
 '<details data-open="'+esc(r.id)+'|more" '+(s.open.has(r.id+'|more')?'open':'')+'><summary>Ver detalles (estrategia, SEO y trazabilidad)</summary><dl class="schedule-extras">'+extras+'</dl><small>'+esc(r.reason)+'</small>'+(r.blockers.length?'<p class="hint">'+esc(r.blockers.join(' · '))+'</p>':'')+(copy?.provider?'<p class="hint">IA real: '+esc(copy.provider)+(copy.selection?' · '+esc(copy.selection):'')+'</p>':'')+'</details>'+
 (r.incompatible?'':'<details data-open="'+esc(r.id)+'|edit" '+(s.open.has(r.id+'|edit')?'open':'')+'><summary>Editar texto'+(s.edits.has(r.id)?' · modificado':'')+'</summary><div class="schedule-edit">'+field('title','Título',edit.title??copy?.title??'','text')+field('description','Descripción',edit.description??copy?.description??'','area')+field('hashtags','Hashtags',edit.hashtags??(copy?.hashtags??[]).join(' '),'text')+'</div></details>');
}
const ytSelect=(s,key,id,label,options)=>'<label>'+esc(label)+' <select id="'+id+'" data-yt="'+key+'"><option value="">Selecciona</option>'+options.map(([v,l])=>'<option value="'+v+'" '+(s.yt[key]===v?'selected':'')+'>'+l+'</option>').join('')+'</select></label>';
async function resumeScheduleMuseAssisted(){
 const id=S.channelId,c=cs(),s=c.autoSchedule,pending=s?.musePending;
 if(!s||s.busy||!pending?.handoff)return;
 const reply=document.getElementById('scheduleMuseReply')?.value?.trim()??'';
 if(!reply){s.message='Pega la respuesta JSON real de Muse AI Web antes de continuar hacia GPT y Claude.';render();return;}
 s.busy=true;pending.replyDraft=reply;s.message='Validando respuesta de Muse AI Web y continuando con GPT → Claude…';render();
 try{
  const consensus=await runLocalAgentsConsensus({
   channelId:id,
   confirmed:true,
   assistedResume:{handoffId:pending.handoff.handoffId,responseText:reply}
  });
  if(consensus.status==='ready'){
   const piece=pending.piece;
   s.failures.delete(piece.key);
   const provLabel=(consensus.participatingProviders??[]).map(p=>`${p.provider.toUpperCase()}(${p.model})`).join(' + ');
   for(const copy of consensus.copies??[]){
    s.copies.set(piece.key+'-'+copy.network,{
     ...copy,
     provider:provLabel,
     selection:`Consenso ${consensus.participatingCount}/${consensus.requiredCount} (${consensus.participationMode})`,
     consensusTrace:copy.consensusTrace,
     hadText:true,
     visualFrames:0,
     audio:'text'
    });
   }
   const nextIdx=pending.pieceIndex+1;
   s.musePending=null;
   if(nextIdx<pending.wanted.length){
    for(let pi=nextIdx;pi<pending.wanted.length;pi++){
     const nextPiece=pending.wanted[pi];
     s.message='Consenso de agentes ('+(pi+1)+' de '+pending.wanted.length+'): '+nextPiece.label+'…';render();
     const readRec=async slot=>{const r=recordFor(c,slot+':'+nextPiece.key);return r?.file&&r.file.size<=200*1024?await r.file.text():'';};
     const [esSrt,enSrt,scriptTxt]=await Promise.all([readRec('es'),readRec('en'),readRec('script')]);
     const fallbackText=await pieceText(c,nextPiece);
     const nextRes=await runLocalAgentsConsensus({
      channelId:id,
      confirmed:true,
      allowPartialAgents:pending.allowPartial,
      partialConsentConfirmed:pending.allowPartial,
      piece:{id:nextPiece.key,label:nextPiece.label,format:nextPiece.format,networks:nextPiece.networks,script:scriptTxt||fallbackText,subtitlesEs:esSrt,subtitlesEn:enSrt},
      scheduleContext:{date:s.date,history:s.context?.history,reservations:s.context?.reservations}
     });
     if(nextRes.status==='awaiting_muse_assisted'&&nextRes.handoff){
      s.musePending={piece:nextPiece,pieceIndex:pi,wanted:pending.wanted,allowPartial:pending.allowPartial,handoff:nextRes.handoff,message:nextRes.message,replyDraft:''};
      s.message=nextRes.message;
      return;
     }
     if(nextRes.status==='ready'){
      const pLabel=(nextRes.participatingProviders??[]).map(p=>`${p.provider.toUpperCase()}(${p.model})`).join(' + ');
      for(const copy of nextRes.copies??[]){
       s.copies.set(nextPiece.key+'-'+copy.network,{...copy,provider:pLabel,selection:`Consenso ${nextRes.participatingCount}/${nextRes.requiredCount} (${nextRes.participationMode})`,consensusTrace:copy.consensusTrace,hadText:true,visualFrames:0,audio:'text'});
      }
     }else{
      s.failures.set(nextPiece.key,nextRes.status||'CONSENSUS_BLOCKED');
      s.message=nextRes.message||'Consenso editorial bloqueado.';
      return;
     }
    }
   }
   s.message=`Flujo editorial completo (YouTube Research → Gemini → Muse AI Web → GPT → Claude) preparó ${s.copies.size} destinos.`;
  }else if(consensus.status==='invalid_muse_assisted_response'){
   s.message=consensus.message||'La respuesta de Muse AI Web no cumple el JSON editorial esperado.';
  }else{
   s.musePending=null;
   s.failures.set(pending.piece.key,consensus.status||'CONSENSUS_BLOCKED');
   s.message=consensus.message||'No se completó el flujo editorial.';
  }
 }catch(e){s.message='Error al continuar con Muse AI Web: '+mensajeDe(e.code??e.message);}
 finally{s.busy=false;render();}
}
function renderAutoSchedule(c){
 const s=c.autoSchedule,{rows,classified,gate}=editedRows(s),byId=new Map(classified.map(x=>[x.id,x])),tzName=activeTimezone();
 const locked=Boolean(s.abort||s.remote.size);
 const activeBatch=editorialBatch.active?.channelId===S.channelId?editorialBatch.active:null;
 const batchPending=Boolean(activeBatch&&['running','awaiting_muse_batch','awaiting_muse_assisted','paused'].includes(activeBatch.status));
 const timed=rows.filter(r=>r.at!==null&&!r.excluded),order=new Map(timed.map((r,i)=>[r.id,i+1]));
 const counts=Object.entries(CATEGORIES).map(([k,label])=>[k,label,classified.filter(x=>x.category===k).length]);
 const groups=new Map();for(const r of rows){if(!groups.has(r.key))groups.set(r.key,[]);groups.get(r.key).push(r);}
 const content=[...groups].sort(([a],[b])=>a.localeCompare(b,getLanguage(),{numeric:true})).map(([key,group],i)=>{
  const cover=key==='slides'?c.organized.records.find(x=>x.slot==='slide:1'):c.organized.records.find(x=>x.slot==='cover:'+key);
  const assets=['es','en','vi','script'].filter(k=>c.organized.records.some(x=>x.slot===k+':'+key&&x.file));
  const pieceExcluded=Boolean(s.excludedPieces?.has(key));
  const excludeBtn=!locked?button(pieceExcluded?t('schedule.includePiece'):t('schedule.excludePiece'),{accion:'schedule-exclude:'+key,variante:pieceExcluded?'primary':'secondary',disabled:s.busy}):'';
  return '<article class="schedule-piece'+(pieceExcluded?' is-excluded':'')+'"><header class="schedule-piece-head">'+picture(cover,'schedule-piece-cover')+'<div><small>'+String(i+1).padStart(2,'0')+' · '+esc(group[0].format==='photos'?t('upload.stepCarousel'):'Video')+'</small><h3>'+esc(group[0].label)+'</h3><p class="hint">'+group.length+' · '+esc(cover?t('upload.selectCover'):t('common.optional'))+' · '+esc(assets.length?assets.join(' · '):t('recognition.priorityNote'))+'</p></div>'+excludeBtn+'</header>'+(s.failures.get(key)==='EDITORIAL_SOURCE_REQUIRED'?'<label>'+esc(t('common.optional'))+'<textarea data-source-note="'+esc(key)+'" rows="2" maxlength="3200">'+esc(s.sourceNotes?.get(key)??'')+'</textarea></label>':'')+'<div class="schedule-platform-grid">'+group.map(r=>{
   const entry=byId.get(r.id);
   const destConn=s.connections?.find(x=>x.provider===r.network);
   const destLabel=destConn?.accountName||destConn?.accountId||r.network;
   const rowEdit=s.edits.get(r.id)??{};
   const cardDate=rowEdit.date||r.customDate||(r.at?limaDate(r.at,0,tzName):s.date);
   const minLead=PLATFORM_MIN_SCHEDULE_MINUTES[r.network]??15;
   const quickRow=!r.incompatible&&!r.excluded&&!locked?'<div class="schedule-quick-row">'+
    [['+10m',10],['+15m',15],['+30m',30],['+1h',60]].map(([lbl,mins])=>button(lbl,{accion:'schedule-quick:'+r.id+':'+mins,disabled:mins<minLead,variante:'secondary'})).join('')+
    button(t('common.today'),{accion:'go:laboratorio',disabled:true,variante:'secondary'})+'<small class="hint">Min. +'+minLead+' min</small></div>':'';
   return '<section class="schedule-platform-card schedule-'+r.network+'" data-category="'+entry.category+'"><div class="row between"><div class="row">'+platformLogo(r.network)+'<small class="hint">'+esc(destLabel)+'</small></div>'+badge(entry.category==='confirmed'?t('dashboard.confirmedByPlatform'):entry.category==='assisted'?'YT Comunidad':CATEGORIES[entry.category],['ready','confirmed'].includes(entry.category)?'ok':entry.category==='assisted'||entry.category==='permission'?'info':'warn')+'</div><strong class="schedule-hour">'+esc(cardDate)+' · '+esc(r.at===null?'—':F.hm.format(r.at))+'</strong>'+(!r.incompatible&&!r.excluded&&!locked?'<div class="schedule-edit-times"><label>'+esc(t('schedule.customDate'))+' ('+esc(tzName)+')<input type="date" min="'+limaDate(Date.now(),0,tzName)+'" id="ed-'+esc(r.id)+'-date" data-edit="'+esc(r.id)+'|date" value="'+esc(cardDate)+'"></label><label>'+esc(tzName)+'<input type="time" step="60" id="ed-'+esc(r.id)+'-time" data-edit="'+esc(r.id)+'|time" value="'+esc(r.at===null?'':H23.format(r.at))+'"></label></div>'+quickRow:'')+(order.has(r.id)?'<small>#'+order.get(r.id)+'</small>':'')+editorialBlock(s,r,entry,locked)+(()=>{const done=s.remote.get(r.id);if(!done)return '';const steps=done.assistedSteps?.length?'<details class="technical-details"><summary>'+done.assistedSteps.length+'</summary><ul>'+done.assistedSteps.map(st=>'<li>'+esc(st)+'</li>').join('')+'</ul></details>':'';const ytStudio=done.officialStudioUrl?'<p class="row"><a class="btn" href="'+esc(done.officialStudioUrl)+'" target="_blank" rel="noopener noreferrer">YouTube Studio</a>'+(done.state==='assisted_manual_pending'?button(t('common.confirm'),{accion:'hybrid-confirm-assisted:'+r.id,variante:'primary'}):'')+'</p>':'';return steps+ytStudio;})()+'</section>';
  }).join('')+'</div></article>';
 }).join('');
 const timeline=timed.map(r=>'<div class="schedule-time-row"><strong>'+esc(F.hm.format(r.at))+'</strong>'+platformLogo(r.network)+'<span>'+esc(r.label)+(byId.get(r.id).category==='conflict'?' · !':'')+'</span></div>').join('');
 const bars=NETWORKS.map(([n,label])=>{const count=rows.filter(r=>r.network===n&&!r.excluded).length;return '<div class="schedule-bar-row"><span>'+esc(label)+'</span><progress class="schedule-distribution schedule-'+n+'" value="'+count+'" max="'+Math.max(1,rows.length)+'" aria-label="'+esc(label)+'"></progress><strong>'+count+'</strong></div>';}).join('');
 const excluded=gate.excluded.length?'<details class="technical-details" data-open="all|excluded" '+(s.open.has('all|excluded')?'open':'')+'><summary>'+esc(t('schedule.excludedCount',{count:gate.excluded.length}))+'</summary><ul class="note-list">'+gate.excluded.map(x=>'<li><b>'+esc(x.row.label)+' → '+esc(x.row.network)+'</b>: '+esc(CATEGORIES[x.category]+'. '+x.reason)+'</li>').join('')+'</ul></details>':'';
 const totalPiecesCount=Math.max(groups.size,activeBatch?.progress?.totalLoadedPieces??activeBatch?.progress?.totalPieces??0);
 const completedPiecesCount=activeBatch?.progress?.completedPieces??[...groups.keys()].filter(k=>groupHasReadyCopy(groups.get(k),s)).length;
 const failedRowIds=classified.filter(x=>s.remote.get(x.id)&&!CONFIRMED.has(s.remote.get(x.id)?.state)&&!ASSISTED_STATES.has(s.remote.get(x.id)?.state)).map(x=>x.id);
 const partialNotice=activeBatch?.status==='partial_completed'
  ? notice(t('schedule.batchMonitorTitle')+': '+completedPiecesCount+'/'+totalPiecesCount,'warn')
  : '';
 function groupHasReadyCopy(grp,sched){return grp.some(r=>sched.copies.has(r.id));}
 const museAssistedCard=s.musePending?.handoff
  ? '<details class="card details-card"><summary>Muse Web (fallback)</summary><div class="card__body">'+
    '<pre class="muse-web-prompt">'+esc(s.musePending.handoff.promptText)+'</pre>'+
    '<div class="row">'+button(t('common.apply'),{accion:'schedule-muse-copy'})+'</div>'+
    '<textarea id="scheduleMuseReply" class="muse-web-textarea" rows="4" placeholder="JSON...">'+esc(s.musePending.replyDraft??'')+'</textarea>'+
    '<div class="row">'+button(t('schedule.resumeBatch'),{accion:'schedule-muse-resume',disabled:s.busy})+button(t('common.cancel'),{accion:'schedule-muse-cancel',disabled:s.busy})+'</div></div></details>'
  : '';
 const playlistOpts=[['', 'Auto'], ...(s.playlists??[]).map(pl=>[pl.id, pl.title || pl.id])];
 const translateRow=activeBatch&&['completed','partial_completed','completed_with_errors'].includes(activeBatch.status)
  ? '<div class="row"><small class="hint">'+esc(t('preview.translateResults',{lang:activeEditorialLanguage().toUpperCase()}))+'</small>'+SUPPORTED_LANGUAGES.map(l=>button(l.label,{accion:'schedule-translate:'+l.code,disabled:editorialBatch.busy||locked})).join('')+'</div>'
  : '';
 return pageHead(t('schedule.title'),t('schedule.subtitle'))+
 '<div data-live-batch-panel>'+renderBackgroundBatchPanel({batch:editorialBatch.active,notifications:editorialBatch.notifications,busy:editorialBatch.busy,replyDraft:editorialBatch.replyDraft,pollError:editorialBatch.pollError,museConnector:museWebUi.connector??localAgents.status?.museConnector??null})+'</div>'+
 partialNotice+
 museAssistedCard+
 card(t('schedule.selectDay'),
  '<div class="schedule-mode-bar">'+button(t('schedule.generateAiSchedule'),{accion:'schedule-mode:ai',variante:s.scheduleMode!=='manual'?'primary':'secondary',disabled:locked})+button(t('schedule.generateManualSchedule'),{accion:'schedule-mode:manual',variante:s.scheduleMode==='manual'?'primary':'secondary',disabled:locked})+button(t('common.today'),{accion:'schedule-date:today',variante:s.date===limaDate(Date.now(),0,tzName)?'primary':'secondary',disabled:locked})+button(t('common.tomorrow'),{accion:'schedule-date:tomorrow',variante:s.date===limaDate(Date.now(),1,tzName)?'primary':'secondary',disabled:locked})+'<label>'+esc(t('schedule.customDate'))+' <input type="date" id="autoScheduleDate" min="'+limaDate(Date.now(),0,tzName)+'" value="'+esc(s.date)+'" '+(locked?'disabled':'')+'></label></div><p class="hint">'+esc(t('schedule.timezoneActive'))+': '+esc(tzName)+' · '+esc(s.date)+'</p>')+
 card(t('schedule.batchMonitorTitle'),'<div class="row"><label>'+esc(t('schedule.copyLengthLabel'))+'<select id="scheduleCopyLength" '+(s.busy?'disabled':'')+'>'+[['express',t('schedule.copyExpress')],['balanced',t('schedule.copyBalanced')],['detailed',t('schedule.copyDetailed')]].map(([v,l])=>'<option value="'+v+'" '+((s.copyLength||'balanced')===v?'selected':'')+'>'+esc(l)+'</option>').join('')+'</select></label>'+button(batchPending?t('dashboard.batchRunning'):t('schedule.resumeBatch'),{accion:'schedule-regenerate',variante:'primary',disabled:s.busy||locked||batchPending})+button(t('common.verifyNow'),{accion:'gate-check',disabled:s.busy||locked})+'</div>'+translateRow+'<p class="hint">'+esc(s.sourceMessage||'YouTube Research → Gemini → Muse MCP → GPT → Claude')+'</p>')+
 '<div class="kpis">'+kpi(t('transfers.tablePiece'),totalPiecesCount,completedPiecesCount)+' '+kpi(t('transfers.tableNetwork'),rows.length,'')+' '+kpi(t('schedule.eligibleCount',{count:gate.eligible.length}),gate.eligible.length,'')+' '+kpi(t('dashboard.confirmedPostsCard'),classified.filter(x=>x.category==='confirmed').length,'')+'</div>'+
 card(t('dashboard.aiMotorCard'),notice(s.busy?s.message||t('common.analyzing'):s.message||t('common.pending'),'info')+'<p><b>YouTube:</b> '+esc(s.hours.basis==='history'?t('schedule.historyBasisNote',{count:s.hours.samples}):t('schedule.provisionalNote'))+'</p>'+
 (s.context?.analytics?.status==='verified'?'<p>YouTube Analytics API · '+s.context.analytics.rows.length+' d · '+formatNumber(s.context.analytics.rows.reduce((sum,x)=>sum+x.views,0))+'</p>':'<p class="hint">YouTube Analytics: '+esc(s.context?.analytics?.status??t('common.unavailable'))+'</p>'))+
 card(t('schedule.youtubeDeclarations'),'<div class="row">'+ytSelect(s,'visibility','ytVisibility',t('lab.title'),[['public','Public']])+ytSelect(s,'audience','ytAudience',t('schedule.madeForKids'),[['no',t('common.no')],['yes',t('common.yes')]])+ytSelect(s,'synthetic','ytSynthetic',t('schedule.syntheticMedia'),[['no',t('common.no')],['yes',t('common.yes')]])+ytSelect(s,'paidPromo','ytPaidPromo',t('schedule.paidPromo'),[['no',t('common.no')],['yes',t('common.yes')]])+ytSelect(s,'playlistId','ytPlaylistId','YouTube Playlist',playlistOpts)+'</div>')+
 card(t('transfers.tableNetwork'),'<div class="schedule-bars">'+bars+'</div>')+card(t('dashboard.upcomingPosts'),'<div class="schedule-time-list">'+(timeline||empty(t('dashboard.noUpcomingPosts')))+'</div>')+card(t('preview.editorialTitle'),'<div class="auto-schedule-timeline">'+(content||empty(s.busy?t('common.analyzing'):t('common.noData')))+'</div>')+
 card(t('settings.ownerAuthTitle'),renderOwnerAuthPanel({inline:true})+'<div class="row">'+counts.map(([k,label,n])=>badge(label+': '+n,k==='ready'?'ok':n?'warn':'neutral')).join('')+'</div>'+excluded+
 (gate.eligible.length?'<p>'+toggle('scheduleAccept',t('schedule.eligibleCount',{count:gate.eligible.length}),s.accepted,'schedule-accept')+'</p>':'')+
 '<div class="row">'+button(t('schedule.approveAndScheduleAll'),{accion:'schedule-approve',variante:'primary',disabled:!gate.enabled})+button(t('schedule.resumeBatch'),{accion:'schedule-regenerate',disabled:s.busy||locked||batchPending})+(failedRowIds.length?button(t('transfers.retryFailedOnly'),{accion:'schedule-retry-failed',variante:'primary',disabled:s.busy}):'')+button(t('common.save'),{accion:'schedule-save',disabled:s.busy||!s.identities})+button(s.abort?t('common.cancel'):t('schedule.cancelBatch'),{accion:'schedule-cancel',disabled:s.busy&&!s.abort})+'</div>'+
 (gate.enabled?'':'<ul class="note-list">'+gate.reasons.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul>'));
}
async function generateAiDrafts(){
  const id=S.channelId,c=cs(id),o=c.organized;if(!o||c.draftBusy||S.busy||S.hashing||aiLocal.busy)return;
  const ready=aiLocal.connections.filter(x=>x.testedModel);
  if(!ready.length){c.draftError='Primero conecta y prueba un modelo en Inteligencias artificiales.';render();return;}
  const sourcePieces=o.videos.filter(v=>v.slot==='video').map(v=>({key:String(v.index),label:v.original}));
  if(sourcePieces.length>20){c.draftError='Prueba oficial: máximo 20 Reels narrados por solicitud.';render();return;}
  c.draftBusy=true;c.draftError='';render();
  try{
    const pieces=[];
    for(const p of sourcePieces){const read=async slot=>{const r=o.records.find(x=>x.slot===slot+':'+p.key);return r?.file&&r.file.size<=200*1024?await r.file.text():'';};
      const text=(subtitleText(await read('es')||await read('en'))||await read('script')).trim().slice(0,1600);
      const networks=chosenNetworks(c,p.key);if(text&&networks.length)pieces.push({id:p.key,source:text,networks});
    }
    if(!pieces.length){c.draftError='No hay Reels con texto y destinos seleccionados.';return;}
    if(!confirm('Autorizar envío de hasta 1600 caracteres de SRT/guion por Reel a los proveedores probados ('+ready.map(x=>x.provider).join(', ')+'). Máximo '+(pieces.length*2)+' llamadas de API con hasta 1024 tokens de salida solicitados cada una. Pueden generar cargos. No se envían videos ni se publica. ¿Continuar?'))return;
    const response=await localAiConnection({action:'prepare',channelId:id,confirmed:true,pieces,maxCalls:pieces.length*2,batchId:'drafts-'+randomId(),budget:{maxCalls:pieces.length*2,maxUsd:0.5}});
    aiLocal.connections=response.connections??[];
    if(c.organized!==o)return;
    const previous=new Map((c.drafts??[]).map(p=>[p.key,p]));
    for(const item of response.results??[]){if(item.status!=='ready')continue;const old=previous.get(item.id);const label=sourcePieces.find(p=>p.key===item.id)?.label??item.id;const merged=new Map((old?.drafts??[]).map(d=>[d.network,d]));for(const d of item.copies)merged.set(d.network,{...d,provider:item.provider});previous.set(item.id,{key:item.id,label,source:'IA autorizada · sin tendencias verificadas',drafts:[...merged.values()]});}
    c.drafts=[...previous.values()];c.consent=false;
    const n=(response.results??[]).filter(p=>p.status==='ready').length;
    c.draftError=n===pieces.length?'':n+'/'+pieces.length+' Reels preparados con IA. Revisa los restantes; no se confirma publicación.';
  }catch(e){c.draftError='Preparación IA no confirmada: '+(e.code??'ERROR')+'. No se reenvía automáticamente.';}
  finally{c.draftBusy=false;if(S.channelId===id)render();}
}
async function generateContentDrafts(){
  const id=S.channelId,c=cs(id),o=c.organized;if(!o||c.draftBusy)return;
  c.draftBusy=true;c.draftError='';render();
  try{
    const result=[];
    const pieces=o.videos.map(v=>({key:String(v.index),label:v.original,musicOnly:v.slot==='carousel-video'}));if(o.records.some(r=>r.slot.startsWith('slide:')))pieces.push({key:'slides',label:'Carrusel de imágenes'});
    for(const p of pieces){
      const es=o.records.find(r=>r.slot==='es:'+p.key),en=o.records.find(r=>r.slot==='en:'+p.key),script=o.records.find(r=>r.slot==='script:'+p.key);
      const read=async r=>r?.file&&r.file.size<=200*1024?await r.file.text():'';
      const esText=await read(es),enText=await read(en),text=subtitleText(esText||enText),extra=await read(script),source=text||extra;
      const drafts=networkOptions(p.key).map(([network])=>{const d=localEditorialDraft(source,network,{format:p.key==='slides'?'photos':'reel'});return d?{...d,network}:null;}).filter(Boolean);
      result.push({...p,source:p.musicOnly&&!source?'Video musical sin narración · análisis visual real pendiente':text?'Fuente: '+((esText?es:en)?.original??'SRT')+(extra?' · guion adicional disponible':''):extra?'Fuente: '+script.original:'Falta texto de esta pieza',drafts});
    }
    c.drafts=result;
  }catch{c.draftError='No se pudieron leer algunos textos.';}finally{c.draftBusy=false;if(S.channelId===id)render();}
}
// ---- Backend de simulación: fuente de verdad. Ningún temporizador local puede confirmar transferencia o publicación. ----
async function refreshServer(id = S.channelId) {
  try {
    const ch = await loadChannels();
    S.server.channels = new Map(ch.channels.map((c) => [c.id, c]));
    S.server.capabilities = (await loadCapabilities()).platforms;
    S.server.publications.set(id, (await loadPublications(id)).publications);
    S.server.ok = true;
    // La pausa vive en el servidor: si todos los canales están pausados es la global; si no, las de cada canal.
    const all = ch.channels.length > 0 && ch.channels.every((c) => c.paused);
    S.pausedAll = all; S.pausedChan = new Set(all ? [] : ch.channels.filter((c) => c.paused).map((c) => c.id));
  } catch { S.server.ok = false; }
  render();
}
const CHUNK = 4 * 1024 * 1024, MAX_SIM_CHUNKS = 64; // 4 MiB = máximo que acepta el backend
const canSimulateTransfer = (j) => j.state === 'prepared' && !j.bloqueoLocal && j.ruta !== 'manual' && j.bytes >= 0 && j.key;
/** Offsets simulados con el backend (init + confirm por trozos). Solo cuenta bytes: no se lee ni se envía ningún archivo. */
async function simulateTransfers() {
  const id = S.channelId; if (S.transferring) return;
  S.transferring = true; render();
  const patch = (key, xfer) => { const c = cs(id); c.jobs = c.jobs.map((j) => (j.key === key ? { ...j, xfer } : j)); };
  try {
    for (const job of cs(id).jobs.filter(canSimulateTransfer)) {
      const session = await beginTransfer({ channelId: id, idempotencyKey: job.key, byteCount: job.bytes, chunkBytes: CHUNK });
      let confirmed = session.confirmedOffset; patch(job.key, { confirmed, total: job.bytes });
      for (const { offset, length } of planChunks(job.bytes, CHUNK, confirmed).slice(0, MAX_SIM_CHUNKS)) {
        confirmed = (await confirmChunk({ sessionId: session.sessionId, offset, length })).confirmedOffset;
        patch(job.key, { confirmed, total: job.bytes });
      }
      render();
    }
    S.apiError = null;
  } catch (error) { S.apiError = mensajeDe(error.code); }
  finally { S.transferring = false; render(); }
}

function selectChannel(id) {
  if (id === '__all__') {
    S.channelId = '__all__'; S.channelMenuOpen = false; accountCheckOpen = null; accountCheckMessage = ''; connPanel.seq++; connPanel.overview=null; workflowGate.data=null;
    render();
    return;
  }
  if (activeChannelList().some((c) => c.id === id)) {
    S.channelId = id; S.channelMenuOpen = false; accountCheckOpen = null; accountCheckMessage = ''; connPanel.seq++; connPanel.overview=null; workflowGate.data=null;
    if (brandState.officialMode && brandState.brands.some(b => b.id === id)) {
      brandState.activeBrandId = id;
      void runBrandAction({ action: 'activate', brandId: id }).catch(() => {});
    }
    render();void refreshWorkflowGate();void refreshServer(id);
    if (current() === 'redes' || current() === 'ia') void refreshConnectionsPanel(id);
    if (current() === 'dashboard' || current() === 'ia') void refreshBrainChannelAnalysisUi(id);
  }
} // solo cambia la vista; no borra nada
async function ownerAuthActionUi(action){
 if(ownerAuthState.busy)return;
 ownerAuthState.busy=true;ownerAuthState.message='';render();
 try{
  if(action==='setup'){
   const key=document.getElementById('ownerSetupKey')?.value??'';
   const confirmKey=document.getElementById('ownerSetupConfirm')?.value??'';
   const ttlMinutes=Number(document.getElementById('ownerSetupTtl')?.value||480);
   const persistAcrossRestarts=Boolean(document.getElementById('ownerSetupPersist')?.checked);
   if(key.length<8)throw Error('La clave privada debe tener al menos 8 caracteres.');
   if(key!==confirmKey)throw Error('Las claves ingresadas no coinciden.');
   ownerAuthState.status=await setupOwnerApprovalKey({newKey:key,confirmKey,ttlMinutes,persistAcrossRestarts});
   ownerAuthState.message='Clave privada guardada de forma segura y sesión autorizada.';
  }else if(action==='unlock'||action==='unlock-inline'){
   const inline=action==='unlock-inline';
   const keyEl=document.getElementById(inline?'scheduleOwnerKey':'ownerUnlockKey');
   const key=keyEl?.value??'';
   const ttlMinutes=Number(document.getElementById(inline?'scheduleOwnerTtl':'ownerUnlockTtl')?.value||480);
   const persistAcrossRestarts=Boolean(document.getElementById(inline?'scheduleOwnerPersist':'ownerUnlockPersist')?.checked);
   if(keyEl)keyEl.value='';
   if(!key)throw Error('Escribe tu clave privada del propietario.');
   ownerAuthState.status=await authorizeOwnerSession({key,ttlMinutes,persistAcrossRestarts});
   ownerAuthState.message='Sesión del propietario autorizada. Ya no se pedirá la clave repetidamente durante su vigencia.';
  }else if(action==='revoke'){
   ownerAuthState.status=await revokeOwnerSession();
   ownerAuthState.message='Autorización de sesión cerrada.';
  }else if(action==='change'){
   const currentKey=document.getElementById('ownerCurKey')?.value??'';
   const newKey=document.getElementById('ownerNewKey')?.value??'';
   const confirmNew=document.getElementById('ownerNewConfirm')?.value??'';
   if(newKey.length<8)throw Error('La nueva clave debe tener al menos 8 caracteres.');
   if(newKey!==confirmNew)throw Error('Las nuevas claves no coinciden.');
   ownerAuthState.status=await changeOwnerApprovalKey({currentKey,newKey,confirmKey:confirmNew});
   ownerAuthState.message='Clave privada actualizada sin afectar DPAPI ni cuentas conectadas.';
  }else if(action==='recovery-request'){
   const res=await requestOwnerKeyRecovery();
   ownerAuthState.showRecovery=true;
   ownerAuthState.recoveryPath=res?.recoveryFilePath??null;
   ownerAuthState.message='Código local de recuperación generado en el equipo.';
  }else if(action==='recovery-confirm'){
   const recoveryCode=document.getElementById('ownerRecoveryCode')?.value?.trim()??'';
   const newKey=document.getElementById('ownerRecoveryNewKey')?.value??'';
   const confirmNew=document.getElementById('ownerRecoveryConfirm')?.value??'';
   if(!recoveryCode)throw Error('Ingresa el código generado en el archivo local.');
   if(newKey.length<8)throw Error('La nueva clave debe tener al menos 8 caracteres.');
   if(newKey!==confirmNew)throw Error('Las nuevas claves no coinciden.');
   ownerAuthState.status=await confirmOwnerKeyRecovery({recoveryCode,newKey,confirmKey:confirmNew});
   ownerAuthState.showRecovery=false;
   ownerAuthState.message='Clave restablecida y sesión desbloqueada sin alterar la bóveda de credenciales.';
  }
 }catch(e){
  ownerAuthState.message=mensajeDe(e.code??e.message??'OWNER_AUTH_ERROR');
  await refreshOwnerAuthStatus();
 }finally{
  ownerAuthState.busy=false;
  render();
 }
}

function labComputeScheduleIso(){
 const m=labState.scheduleMode||'now';
 if(m==='now')return {publishImmediately:true,scheduledFor:null};
 const mins={ '5m':5, '15m':15, '30m':30, '60m':60 }[m];
 if(mins)return {publishImmediately:false,scheduledFor:new Date(Date.now()+mins*60000).toISOString()};
 if(labState.customDate&&labState.customTime){
  const ms=zonedDateTimeToUtcMs(labState.customDate,labState.customTime,activeTimezone());
  if(Number.isFinite(ms))return {publishImmediately:false,scheduledFor:new Date(ms).toISOString()};
 }
 return {publishImmediately:false,scheduledFor:null};
}

async function labActionUi(action,value=''){
 if(action==='select-net'){labState.platform=value||'youtube';labState.preflight=null;render();return;}
 if(labState.busy)return;
 const id=S.channelId,c=cs(),pieces=schedulePieces(c);
 const piece=pieces.find(p=>p.key===labState.pieceKey)||pieces[0]||null;
 if(piece&&!labState.pieceKey)labState.pieceKey=piece.key;
 labState.busy=true;render();
 try{
  if(action==='preflight'){
   const {publishImmediately,scheduledFor}=labComputeScheduleIso();
   const esRec=piece?recordFor(c,'es:'+piece.key):null;
   const enRec=piece?recordFor(c,'en:'+piece.key):null;
   const res=await runLabPreflight({
    channelId:id,
    platform:labState.platform,
    format:piece?.format==='photos'?'carousel':'video',
    slideCount:piece?.slideCount??0,
    scheduledFor,
    publishImmediately,
    hasSrtEs:Boolean(esRec?.file),
    hasSrtEn:Boolean(enRec?.file),
    allowWithoutSrtForLab:Boolean(labState.allowWithoutSrtForLab)
   });
   labState.preflight=res;
   labState.evidences.push({
    platform:labState.platform,
    testType:labState.testType,
    operationLabel:'Preflight sin publicación',
    requestedAt:res.requestedAt,
    respondedAt:res.respondedAt,
    durationMs:Date.parse(res.respondedAt)-Date.parse(res.requestedAt),
    transferState:'not_started',
    publishState:'checked',
    scheduleState:res.scheduleCheck?.ok?'valid':'invalid',
    failureReason:res.canPublishReal?null:(res.scheduleCheck?.note||(!res.srtRequirement?.ok?'Falta SRT ES+EN o marcar excepción de Laboratorio':null))
   });
   if(labState.copyMode!=='manual'&&piece){
    const copy=c.autoSchedule?.copies?.get(piece.key+'-'+labState.platform);
    if(copy){labState.title=copy.title||labState.title;labState.description=copy.description||labState.description;}
   }
  }else if(action==='recognize'){
   if(!piece)throw Error('Selecciona una pieza cargada primero.');
   const t0=Date.now();
   const esRec=recordFor(c,'es:'+piece.key),enRec=recordFor(c,'en:'+piece.key),viRec=recordFor(c,'vi:'+piece.key),scriptRec=recordFor(c,'script:'+piece.key);
   const [esSrt,enSrt,viSrt,scriptTxt]=await Promise.all([esRec?.file?esRec.file.text():'',enRec?.file?enRec.file.text():'',viRec?.file?viRec.file.text():'',scriptRec?.file?scriptRec.file.text():'']);
   const hasScriptOrSrt=Boolean((scriptTxt||'').trim()||subtitleText(esSrt)||subtitleText(enSrt)||subtitleText(viSrt));
   const images=hasScriptOrSrt?[]:await pieceImages(c,piece).catch(()=>[]);
   const vFile=!hasScriptOrSrt&&piece.format!=='photos'?c.organized?.videos?.find(x=>String(x.index)===piece.key)?.file:null;
   const audio=vFile?await extractAudio(vFile).catch(()=>null):null;
   const probe=probeFor(c,piece.key);
   const audioSec=audio?.seconds??audio?.durationSec??null;
   const framesSlice=images.slice(0,3);
   const res=await recognizeMediaPiece({
    piece:{id:piece.key,label:piece.label,format:piece.format==='photos'?'carousel':'video',musicOnly:Boolean(piece.musicOnly),slideCount:piece.slideCount||0,script:scriptTxt,subtitlesEs:esSrt,subtitlesEn:enSrt,subtitlesVi:viSrt,images:framesSlice,audio:audio?.data||null,mediaInspection:{probe:probe?{durationMs:probe.durationMs,width:probe.width,height:probe.height}:null,hasAudio:Boolean(audio?.data),audioDurationSec:audioSec,visualFramesCount:images.length,...(framesSlice.length?{frames:framesSlice,images:framesSlice}:{}),...(audio?.data?{audio:audio.data}:{})}}
   });
   labState.recognition=res.recognition;
   if(!labState.title)labState.title=piece.label.replace(/\.[^.]+$/,'');
   if(!labState.description)labState.description=res.recognition?.factualContext||'';
   labState.evidences.push({
    platform:labState.platform,
    testType:'media_recognition',
    operationLabel:'Reconocimiento multimedia en memoria',
    requestedAt:new Date(t0).toISOString(),
    respondedAt:new Date().toISOString(),
    durationMs:Date.now()-t0,
    transferState:'memory_only',
    publishState:'checked',
    scheduleState:'N/A'
   });
  }else if(action==='execute-real'){
   if(!ownerAuthState.status?.unlocked)throw Error('Autoriza primero tu sesión de propietario.');
   if(!labState.preflight?.canPublishReal)throw Error('Ejecuta primero "1. Validar preflight" hasta obtener estado apto.');
   if(labState.platform==='youtube'&&!labState.declarationsConfirmed)throw Error('Confirma las declaraciones obligatorias de YouTube.');
   if(!confirm('¿Confirmas ejecutar UNA operación real autorizada en '+labState.platform.toUpperCase()+' (visibilidad: '+(labState.visibility||'private')+')?'))return;
   const {publishImmediately,scheduledFor}=labComputeScheduleIso();
   const requestedAt=new Date().toISOString();
   const t0=Date.now();
   const title=(labState.title||'').trim()||piece?.label||'Prueba controlada MR';
   const description=(labState.description||'').trim()||title;
   const f=officialFiles(c).get(piece.key)??{};
   const dest=labState.preflight?.contract;
   let contentDigest=sha256Text(id+':'+piece.key+':'+title);
   if(f.media)contentDigest=await hashFile(f.media);
   const item={
    id:piece.key+'-'+labState.platform,
    key:piece.key,
    network:labState.platform,
    platform:labState.platform,
    format:piece.format==='photos'?'carousel':'reel',
    accountId:dest?.remoteId??dest?.officialAccountId??'default',
    storageChannelId:dest?.storageChannelId??'native',
    contentDigest,
    mediaBytes:f.media?.size??0,
    mimeType:f.media?.type||'video/mp4',
    title,
    description,
    publishImmediately,
    scheduledFor,
    privacyStatus:labState.visibility||'private',
    audienceMadeForKids:Boolean(labState.audienceMadeForKids),
    containsSyntheticMedia:Boolean(labState.containsSyntheticMedia),
    hasPaidProductPlacement:Boolean(labState.paidPromo),
    declarationsConfirmed:Boolean(labState.declarationsConfirmed),
    allowWithoutSrtForLab:Boolean(labState.allowWithoutSrtForLab),
    approvedByOwner:true
   };
   const res=f.media
    ? await executeHybridStream({brandId:id,approved:true,item,file:f.media})
    : await executeHybridItem({brandId:id,approved:true,item});
   const ev=res?.evidence??res?.job??res??{};
   labState.evidences.push({
    platform:labState.platform,
    testType:labState.testType,
    operationLabel:publishImmediately?'Publicación inmediata autorizada':'Operación oficial autorizada',
    requestedAt:ev.requestedAt||requestedAt,
    respondedAt:ev.respondedAt||new Date().toISOString(),
    durationMs:ev.durationMs??(Date.now()-t0),
    remoteId:ev.remoteId??res?.remoteId??null,
    remoteUrl:ev.remoteUrl??res?.remoteUrl??null,
    transferState:ev.transferState??res?.state??'transferred',
    publishState:ev.publishState??res?.state??'N/D',
    scheduleState:ev.scheduleState??'N/D',
    failureReason:ev.failureReason??res?.error??null
   });
  }else if(action==='verify-remote'){
   const t0=Date.now();
   const r=await reconcileHybridJobs(id);
   labState.evidences.push({
    platform:labState.platform,
    testType:'post_verify',
    operationLabel:'Verificación remota posterior ('+(r?.reconciledCount??0)+' reconciliados)',
    requestedAt:new Date(t0).toISOString(),
    respondedAt:new Date().toISOString(),
    durationMs:Date.now()-t0,
    transferState:'verified',
    publishState:'checked',
    scheduleState:'checked'
   });
  }
 }catch(e){
  labState.evidences.push({
   platform:labState.platform,
   testType:labState.testType,
   operationLabel:'Error en Laboratorio ('+action+')',
   requestedAt:new Date().toISOString(),
   respondedAt:new Date().toISOString(),
   durationMs:0,
   publishState:'failed',
   failureReason:mensajeDe(e.code??e.message??'LAB_ERROR')
  });
 }finally{
  labState.busy=false;
  render();
 }
}

async function retryMissingBatchUi(batchId){
 if(editorialBatch.busy||!batchId)return;
 const c=cs(),s=c.autoSchedule,b=editorialBatch.active;
 if(!b)return;
 editorialBatch.busy=true;if(!patchBatchPanel())render();
 try{
  const missing=(b.pieces??[]).filter(p=>['failed','excluded','blocked'].includes(p.status));
  const updatedPieces=missing.map(p=>({id:p.pieceId,script:s?.sourceNotes?.get(p.pieceId)||undefined}));
  const res=await retryMissingBatchPieces(batchId,updatedPieces);
  if(res?.batch){
   editorialBatch.active=res.batch;
   syncBatchCopiesToSchedule(res.batch);
   if(res.batch.status==='running')scheduleBatchPoll(res.batch.batchId);
  }
  showConnToast('Reintentando exclusivamente '+missing.length+' pieza(s) faltante(s) sin repetir completadas.','ok');
 }catch(e){showConnToast('Reintento parcial: '+mensajeDe(e.code??e.message??'ERROR'),'error');}
 finally{editorialBatch.busy=false;if(!patchBatchPanel())render();}
}

document.addEventListener('click', (e) => {
  const a = e.target.closest('[data-action]'); if (!a) return;
  const [k, ...rest] = a.dataset.action.split(':'); const v = rest.join(':');
  if (k === 'go') location.hash = v;
  else if(k==='gate-check')void refreshWorkflowGate({force:true});
  else if (k === 'chan') selectChannel(v);
  else if(k==='profile-open'){if(localChannels.ready&&!localChannels.busy){localChannels.open=v;render();}}
  else if(k==='profile-close'){if(!localChannels.busy){localChannels.open=null;render();}}
  else if(k==='profile-save')void saveLocalProfile();
  else if(k==='profile-networks'){selectChannel(v);location.hash='redes';}
  // Sample files are not exposed in the production workspace.
  else if(k==='slide-select'){const c=cs(),pos=Number(v);if(S.busy||S.hashing||pos<1||pos>slideSlots(c.organized))return;if(c.slideSelected===pos){c.slideSelected=null;render();}else if(c.slideSelected!=null){swapSlides(c.slideSelected,pos);}else if(recordAt('slide:'+pos)){c.slideSelected=pos;render();}}
  else if (k === 'wizard') { if(!S.busy&&!S.hashing){cs().slideSelected=null;cs().step=Math.max(0,Math.min(5,Number(v)||0));render();} }
  else if (k === 'wizard-next') {if(!S.busy&&!S.hashing){const c=cs();c.approvedSteps.add(c.step);c.slideSelected=null;c.step=Math.min(5,c.step+1);render();/* Editorial preparation takes place in Cronograma after approval. */}}
  else if (k === 'clear-content') {if(!S.busy&&!S.hashing&&confirm('¿Vaciar la selección local? No se eliminarán los originales.')){cs().step=0;cs().platforms.clear();ingest([]);}}
  else if (k === 'asset-preview') showAsset(v);
  else if(k==='cover-open'){openCoverDialog(Number(v));}
  else if(k==='cover-choose'){const [videoIndex,imageIndex]=v.split(':').map(Number);chooseCover(videoIndex,imageIndex);}
  else if(k==='gallery-open')showGallery(0);
  else if(k==='gallery-step')showGallery(Number(v)||0);
  else if(k==='gallery-close'){localPreview.clear();const h=document.getElementById('assetPreviewHost');if(h)h.textContent='Vista cerrada.';}
  else if(k==='network-pick'){const [key,net]=v.split(':'),c=cs();if(S.busy||S.hashing||c.draftBusy||(!networkOptions(key).some(([id])=>id===net)&&!chosenNetworks(c,key).includes(net)))return;const set=new Set(chosenNetworks(c,key));if(set.has(net))set.delete(net);else set.add(net);c.platforms.set(key,[...set]);c.autoSchedule=null;c.consent=false;render();}
  else if (k === 'generate-content-drafts') generateContentDrafts();
  else if (k === 'generate-ai-drafts') generateAiDrafts();
  else if (k === 'copy-draft') {const [key,network]=v.split(':');const d=cs().drafts?.find(p=>p.key===key)?.drafts.find(x=>x.network===network);if(d)navigator.clipboard.writeText([d.title,d.description,d.hashtags.join(' '),d.tags.join(', ')].join('\n')).catch(()=>{cs().draftError='No se pudo copiar; selecciona el texto manualmente.';render();});}
  else if (k === 'local-preview') {
    const r = cs().rec, select = document.getElementById('localMediaSelect'), host = document.getElementById('localMediaHost');
    if (!r || !select || !host || r.issues.some(i => i.codigo === 'DUPLICADO')) return;
    const item = localPreviewFiles(r)[Number(select.value)];
    const file = item && HANDLES.get(hk(S.channelId,item.name));
    if (!localPreview.show(file,host)) host.textContent = 'Archivo no disponible. Selecciona de nuevo la carpeta.';
  }
  else if (k === 'local-preview-close') {
    localPreview.clear();
    const host = document.getElementById('localMediaHost'); if (host) host.textContent = 'Vista cerrada.';
  }
  else if(k==='schedule-start')void startAutoSchedule();
  else if(k==='schedule-date'){const c=cs();if(c.autoSchedule)setScheduleDate(c,limaDate(Date.now(),v==='tomorrow'?1:0,activeTimezone()));}
  else if(k==='schedule-exclude'){const c=cs(),s=c.autoSchedule;if(s&&!s.abort&&!s.remote.size){s.excludedPieces??=new Set();if(s.excludedPieces.has(v))s.excludedPieces.delete(v);else s.excludedPieces.add(v);s.accepted=false;render();}}
  else if(k==='schedule-translate'){
   const targetLang=normalizeLanguage(v),batchId=realAiBatch()?.batchId;
   if(batchId&&!editorialBatch.busy){
    editorialBatch.busy=true;render();
    runEditorialBatchAction({action:'translate',batchId,targetLanguage:targetLang,confirmed:true}).then(res=>{
     if(res?.batch){editorialBatch.active=res.batch;syncBatchCopiesToSchedule(res.batch);}
     if(cs().autoSchedule)cs().autoSchedule.targetLanguage=targetLang;
    }).catch(err=>{showConnToast(mensajeDe(err.code??'ERROR'),'error');}).finally(()=>{editorialBatch.busy=false;render();});
   }
  }
  else if(k==='schedule-retry-failed'){
   const c=cs(),s=c.autoSchedule;
   if(s&&!s.busy){
    for(const [rowId,r] of [...s.remote]){if(!CONFIRMED.has(r?.state)&&!ASSISTED_STATES.has(r?.state))s.remote.delete(rowId);}
    s.accepted=true;
    void approveSchedule();
   }
  }
  else if(k==='piece-music-only'){const c=cs();c.musicOnly??=new Set();if(c.musicOnly.has(v))c.musicOnly.delete(v);else c.musicOnly.add(v);c.autoSchedule=null;render();}
  else if(k==='schedule-regenerate'){const c=cs(),s=c.autoSchedule;if(s&&!s.busy&&!s.abort&&!s.remote.size){const active=editorialBatch.active;if(active?.channelId===S.channelId&&['running','awaiting_muse_batch','awaiting_muse_assisted','paused'].includes(active.status)){s.message='Continúa el lote pendiente desde su panel de progreso; no se duplicarán consultas.';render();return;}s.fromDraft=false;s.reuse=false;s.fresh=false;void prepareAutoSchedule(c);}}
  else if(k==='schedule-save'){const c=cs(),s=c.autoSchedule,store=storage();if(s&&!s.busy){try{if(!store)throw Error('NO_STORAGE');saveDraft(store,serializeDraft({channelId:S.channelId,date:s.date,identities:s.identities,platforms:new Map(schedulePieces(c).map(x=>[x.key,x.networks])),copies:s.copies,edits:s.edits}));s.message='Borrador guardado en este navegador (solo metadatos, huellas y textos). Para recuperarlo tras cerrar, vuelve a elegir los originales.';}catch{s.message='No se pudo guardar el borrador en este navegador.';}render();}}
  else if(k==='draft-restore')restoreDraft();
  else if(k==='draft-delete'){const store=storage();if(store&&confirm('¿Eliminar el borrador guardado?')){deleteDraft(store,S.channelId);cs().pendingDraft=null;render();}}
  else if(k==='schedule-cancel'){const c=cs();if(c.autoSchedule?.abort){c.autoSchedule.abort.abort();c.autoSchedule.message='Transferencia cancelada. Revisa el estado remoto antes de repetir.';render();}else if(c.autoSchedule&&!c.autoSchedule.busy&&confirm('Cancelar cronograma y eliminar su borrador, sin eliminar los archivos seleccionados?')){c.autoSchedule=null;c.consent=false;const store=storage();if(store)deleteDraft(store,S.channelId);location.hash='carga';render();}}
  else if(k==='schedule-approve')void approveSchedule();
  else if(k==='schedule-approve-one')void approveSchedule(v);
  else if(k==='schedule-mode'){const s=cs().autoSchedule;if(s&&!s.abort&&!s.remote.size){s.scheduleMode=v==='manual'?'manual':'ai';render();}}
  else if(k==='schedule-quick'){
   const firstColon=v.indexOf(':'),rowId=v.slice(0,firstColon),mins=Number(v.slice(firstColon+1));
   const s=cs().autoSchedule,tzName=activeTimezone();if(!s||s.abort||s.remote.size)return;
   const targetMs=Date.now()+Math.max(1,mins)*60000+60000;
   const dLima=limaDate(targetMs,0,tzName),tLima=H23.format(targetMs);
   const ed={...(s.edits.get(rowId)??{}),date:dLima,time:tLima,immediate:false};
   s.edits.set(rowId,ed);s.scheduleMode='manual';s.accepted=false;render();
  }
  else if(k==='batch-retry-missing')void retryMissingBatchUi(v);
  else if(k.startsWith('owner-auth-'))void ownerAuthActionUi(k.slice('owner-auth-'.length));
  else if(k==='lab-select-net')void labActionUi('select-net',v);
  else if(k==='lab-preflight')void labActionUi('preflight');
  else if(k==='lab-recognize')void labActionUi('recognize');
  else if(k==='lab-execute-real')void labActionUi('execute-real');
  else if(k==='lab-verify-remote')void labActionUi('verify-remote');
  else if(k==='hybrid-confirm-assisted')void confirmAssistedRow(v);
  // The production interface does not dispatch legacy simulated transfer actions.
  else if (k === 'stats-period') { S.stats.period = v; if(v==='custom'){const day=t=>new Date(t-5*3600000).toISOString().slice(0,10);S.stats.officialStart??=day(Date.now()-29*86400000);S.stats.officialEnd??=day(Date.now());} render(); }
  else if (k === 'stats-metric') { S.stats.metric = v; render(); }
  else if (k === 'stats-sort') { S.stats.sort = v; render(); }
  else if (k === 'dash-platform') { S.dashPlatform = v; render(); }
  else if (k === 'chart-toggle') { S.stats.hidden.has(v) ? S.stats.hidden.delete(v) : S.stats.hidden.add(v); render(); }
  else if (k === 'cal-view') { S.calendar.view = v; render(); }
  else if (k === 'cal-prev') { S.calendar.offset -= 1; render(); }
  else if (k === 'cal-next') { S.calendar.offset += 1; render(); }
  else if (k === 'cal-today') { S.calendar.offset = 0; render(); }
  else if (k === 'cal-select') { S.calendar.selectedId = v; render(); }
  else if (k === 'cal-move') { const [id, to] = v.split(':'); const item = editorialItems().find((i) => i.id === id); const from = item?.proposal ?? item?.state; const verdict = proposalMoveAllowed(from, to); S.calendar.message = verdict.reason; if (verdict.ok && item?.demo) S.calendar.proposal.set(id, to); S.calendar.selectedId = id; render(); }
  else if (k === 'media-prev') { S.media.carouselIndex = Math.max(0, S.media.carouselIndex - 1); render(); }
  else if (k === 'media-next') { S.media.carouselIndex += 1; render(); }
  else if (k === 'media-index') { S.media.carouselIndex = Number(v) || 0; render(); }
  else if (k === 'media-lightbox') { S.media.lightbox = true; render(); }
  else if (k === 'media-lightbox-close') { S.media.lightbox = false; render(); }
  else if (k === 'editorial-pilot') executeEditorialPilot();
  else if (k === 'save-preferences') savePreferences();
  else if(k==='clear-connection-notices'){accountNotices.clear(S.channelId);accountCheckMessage='';render();}
  else if(k==='refresh-notices'){render();}
  else if(k==='local-account-open'){accountCheckOpen=v;accountCheckMessage='';render();}
  else if(k==='local-account-close'){accountCheckOpen=null;accountCheckMessage='';render();}
  else if(k==='local-account-check')verifyAccountUi(v);
  else if(k==='local-account-recheck')savedAccountAction(v,'recheck');
  else if(k==='local-account-refresh'){accountCheckOpen=null;googleAuthUrl='';void refreshSavedAccounts();}
  else if(k==='google-oauth-start')void beginGoogleLogin();
  else if(k==='local-account-disconnect'){if(confirm('¿Eliminar la credencial local de esta cuenta?'))savedAccountAction(v,'disconnect');}
  else if(k==='conn-verify')void runConnPanelAction(v,'verify');
  else if(k==='conn-permissions')void runConnPanelAction(v,'permissions');
  else if(k==='conn-renew')void runConnPanelAction(v,'renew');
  else if(k==='conn-disconnect'){if(confirm('¿Eliminar la credencial local de esta cuenta? La autorización remota en el proveedor no se revoca.'))void runConnPanelAction(v,'disconnect');}
  else if(k==='conn-revoke'){if(confirm('¿Revocar remotamente el token OAuth de YouTube en Google y eliminar la credencial local?'))void runConnPanelAction(v,'revoke');}
  else if(k==='conn-sweep-now')void sweepConfiguredConnections();
  else if(k==='conn-alerts-clear')void clearConnAlerts();
  else if(k==='conn-toast-close'){connPanel.toast=null;if(!patchIaAgentPanel())render();}
  else if(k==='zernio-connect')void handleZernioAction('connect');
  else if(k==='zernio-refresh')void handleZernioAction('refresh');
  else if(k==='zernio-disconnect')void handleZernioAction('disconnect');
  else if(k==='chan-add-new'){S.channelMenuOpen=false;brandState.creatingNew=true;location.hash='canales';render();}
  else if(k==='chan-manage'){S.channelMenuOpen=false;location.hash='canales';render();}
  else if(k==='brand-reload'||k==='brand-overview-refresh')void refreshRealBrands({syncActive:true});
  else if(k==='brand-create-open'){brandState.creatingNew=true;render();}
  else if(k==='brand-create-cancel'){brandState.creatingNew=false;render();}
  else if(k==='brand-create-submit'){const name=document.getElementById('newBrandName')?.value?.trim(),avatarPlatform=document.getElementById('newBrandIdentity')?.value||'youtube',editorialLanguage=document.getElementById('newBrandLang')?.value||undefined,timezone=document.getElementById('newBrandTimezone')?.value||undefined;if(!name){showConnToast(t('channels.brandNamePlaceholder'),'warn');render();}else void executeBrandAction({action:'create',name,avatarPlatform,editorialLanguage,timezone},name);}
  else if(k==='brand-edit-open'){brandState.editingBrandId=v;render();}
  else if(k==='brand-edit-cancel'){brandState.editingBrandId=null;render();}
  else if(k==='brand-edit-save'){const name=document.getElementById('editBrandName')?.value?.trim()??'',avatarPlatform=document.getElementById('editBrandIdentity')?.value||'youtube',editorialLanguage=document.getElementById('editBrandLang')?.value,timezone=document.getElementById('editBrandTimezone')?.value;void executeBrandAction({action:'update',brandId:v,name,avatarPlatform,editorialLanguage,timezone},t('common.saveChanges'));}
  else if(k==='brand-refresh')void executeBrandAction({action:'refresh_stats',brandId:v,force:true},t('common.saveChanges'));
  else if(k==='brand-select-dest'){const [brandId,platform,...restId]=v.split(':');const remoteId=restId.join(':');void executeBrandAction({action:'select_destination',brandId,platform,remoteId},platform);}
  else if(k==='brand-connect'){selectChannel(v);location.hash='redes';}
  else if(k==='brand-delete'){if(confirm(t('channels.deleteBrand')+'?'))void executeBrandAction({action:'delete',brandId:v},t('common.saveChanges'));}
  else if(k==='brand-unlink-shared'){const firstColon=v.indexOf(':'),brandId=v.slice(0,firstColon),accountKey=v.slice(firstColon+1);void executeBrandAction({action:'unlink_shared_connection',brandId,accountKey},t('common.saveChanges'));}
  else if(k==='brand-move'){const firstColon=v.indexOf(':'),fromBrandId=v.slice(0,firstColon),accountKey=v.slice(firstColon+1);const sel=document.querySelector(`[data-move-target="${CSS.escape(fromBrandId+':'+accountKey)}"]`),raw=sel?.value||'';if(raw.startsWith('share:')){const toBrandId=raw.slice(6);void executeBrandAction({action:'link_shared_connection',fromBrandId,accountKey,toBrandId},t('common.saveChanges'));}else{const dest=raw.startsWith('move:')?raw.slice(5):raw;if(dest==='__new__'){const newName=prompt(t('channels.brandNamePlaceholder'));if(newName&&newName.trim())void executeBrandAction({action:'move_account',fromBrandId,accountKey,newBrandName:newName.trim()},t('common.saveChanges'));}else if(dest){void executeBrandAction({action:'move_account',fromBrandId,accountKey,toBrandId:dest},t('common.saveChanges'));}}}
  else if(k==='local-agent-focus'){localAgents.selected=v;S.aiCenter.selected=v;if(!patchIaAgentPanel())render();const cardEl=document.querySelector(`[data-local-agent-card="${v}"]`);cardEl?.scrollIntoView?.({behavior:'smooth',block:'nearest'});}
  else if(k==='local-agent-mode'){const [prov,mode]=v.split(':');void executeLocalAgentAction('set_auth_mode',prov,{mode});}
  else if(k==='local-agent-check-updates')void executeLocalAgentAction('check_updates');
  else if(k==='local-agent-verify-all')void executeLocalAgentAction('verify_all');
  else if(k==='local-agent-verify')void executeLocalAgentAction('verify',v);
  else if(k==='local-agent-install')void executeLocalAgentAction('install',v);
  else if(k==='local-agent-login')void executeLocalAgentAction('login',v);
  else if(k==='local-agent-reconnect')void executeLocalAgentAction('reconnect',v);
  else if(k==='local-agent-switch')void executeLocalAgentAction('switch_account',v);
  else if(k==='local-agent-cancel-login')void executeLocalAgentAction('cancel_login',v);
  else if(k==='local-agent-disconnect')void executeLocalAgentAction('disconnect',v);
  else if(k==='muse-web-confirm-session')void confirmMuseWebSessionUi();
  else if(k==='muse-web-save-workspace')void saveMuseWorkspaceUrlUi();
  else if(k==='muse-connector-save')void saveMuseConnectorConfigUi();
  else if(k==='cf-save')void saveCloudflareConfigUi();
  else if(k==='cf-start')void cloudflareControlUi('cloudflare_start');
  else if(k==='cf-stop')void cloudflareControlUi('cloudflare_stop');
  else if(k==='cf-verify')void cloudflareControlUi('cloudflare_verify');
  else if(k==='cf-reconnect')void cloudflareControlUi('cloudflare_reconnect');
  else if(k==='muse-connector-reveal-token')void museConnectorTokenActionUi(false);
  else if(k==='muse-connector-rotate-token')void museConnectorTokenActionUi(true);
  else if(k==='muse-connector-copy-setup'){const txt=(museWebUi.connector??localAgents.status?.museConnector)?.setupPrompt;if(txt)navigator.clipboard?.writeText(txt).then(()=>{showConnToast('Prompt del Custom Connector copiado (por tu clic). Pégalo en tu espacio de trabajo de Muse AI.','ok');patchIaAgentPanel();}).catch(()=>{showConnToast('Selecciona y copia el prompt manualmente.','warn');patchIaAgentPanel();});}
  else if(k==='muse-connector-copy-schedule'){const txt=(museWebUi.connector??localAgents.status?.museConnector)?.scheduledTaskPrompt;if(txt)navigator.clipboard?.writeText(txt).then(()=>{showConnToast('Prompt de tarea programada copiado (por tu clic). Pégalo en tu espacio de trabajo de Muse AI.','ok');patchIaAgentPanel();}).catch(()=>{showConnToast('Selecciona y copia el prompt manualmente.','warn');patchIaAgentPanel();});}
  else if(k==='muse-web-test-handoff')void createMuseWebTestHandoffUi();
  else if(k==='muse-web-copy-handoff'){if(museWebUi.handoff?.promptText)navigator.clipboard?.writeText(museWebUi.handoff.promptText).then(()=>{showConnToast('Prompt copiado al portapapeles. Pégalo en https://muse.ai/.','ok');patchIaAgentPanel();}).catch(()=>{showConnToast('Selecciona y copia el prompt manualmente.','warn');patchIaAgentPanel();});}
  else if(k==='muse-web-submit-handoff')void submitMuseWebTestHandoffUi();
  else if(k==='muse-web-clear-handoff'){museWebUi.handoff=null;museWebUi.replyDraft='';if(!patchIaAgentPanel())render();}
  else if(k==='schedule-muse-copy'){const txt=cs().autoSchedule?.musePending?.handoff?.promptText;if(txt)navigator.clipboard?.writeText(txt).then(()=>{cs().autoSchedule.message='Prompt copiado. Pégalo en https://muse.ai/ y vuelve con la respuesta real de Muse.';render();}).catch(()=>{cs().autoSchedule.message='Copia el prompt manualmente desde el recuadro.';render();});}
  else if(k==='schedule-muse-resume')void resumeScheduleMuseAssisted();
  else if(k==='schedule-muse-cancel'){const s=cs().autoSchedule;if(s){s.musePending=null;s.message='Espera asistida de Muse AI Web cancelada por el propietario. No se omitió Muse silenciosamente.';render();}}
  else if(k==='brain-analyze')void runBrainChannelAnalysisUi();
  else if(k==='brain-analyze-force')void runBrainChannelAnalysisUi({forceRefresh:true});
  else if(k==='brain-analyze-contingency')void runBrainChannelAnalysisUi({forceRefresh:true,allowDegradedWithoutGemini:true});
  else if(k==='brain-resume')void runBrainJobControlUi('resume',v);
  else if(k==='brain-contingency')void runBrainJobControlUi('resume',v,{allowDegradedWithoutGemini:true});
  else if(k==='brain-fallback-muse')void runBrainJobControlUi('fallback_muse',v);
  else if(k==='brain-cancel')void runBrainJobControlUi('cancel',v);
  else if(k==='batch-pause')void executeBatchUiAction('pause',v);
  else if(k==='batch-resume')void executeBatchUiAction('resume',v);
  else if(k==='batch-fallback-muse')void executeBatchUiAction('fallback_muse',v);
  else if(k==='batch-retry')void executeBatchUiAction('retry_failed',v);
  else if(k==='batch-cancel')void executeBatchUiAction('cancel',v);
  else if(k==='batch-muse-submit')void executeBatchUiAction('submit_muse_batch',v);
  else if(k==='batch-ack-notifs')void executeBatchUiAction('ack_notifications');
  else if(k==='batch-muse-copy'){const txt=editorialBatch.active?.museBatchHandoff?.promptText;if(txt)navigator.clipboard?.writeText(txt).then(()=>{showConnToast('Lote consolidado copiado (solo por tu clic). Pégalo en https://muse.ai/.','ok');if(!patchBatchPanel())patchIaAgentPanel();}).catch(()=>{showConnToast('Selecciona y copia el bloque JSON manualmente.','warn');if(!patchBatchPanel())patchIaAgentPanel();});}
  else if(k==='ai-connection-open'){if(!aiLocal.busy){S.aiCenter.selected=v;aiLocal.open=v;aiLocal.message='';render();if(v==='gpt')void refreshSiwc();}}
  else if(k.startsWith('siwc-'))void siwcAction(k.slice(5));
  else if(k==='ai-connection-row-disconnect'){if(confirm('¿Eliminar la clave local de este proveedor?'))void aiConnectionAction('disconnect',v);}
  else if(k==='ai-connection-close'){if(!aiLocal.busy){aiLocal.open=null;aiLocal.message='';render();}}
  else if(k.startsWith('ai-connection-'))aiConnectionAction(k.slice('ai-connection-'.length));
  else if (k === 'ai-select') { S.aiCenter.selected = v; render(); }
  else if (k === 'pattern-select') { S.patternLab.selected = v; render(); }
});
document.addEventListener('change', (e) => {
  const t = e.target;
  if(t.dataset?.organizerIndex!==undefined){const c=cs();if(c.organized&&!S.busy&&!S.hashing)ingest(changeContentSlot(c.inventory,c.organized,Number(t.dataset.organizerIndex),t.value));return;}
  if(t.dataset?.pieceNetwork!==undefined){const c=cs(),key=t.dataset.pieceNetwork,set=new Set(chosenNetworks(c,key));if(t.checked)set.add(t.value);else set.delete(t.value);c.platforms.set(key,[...set]);c.drafts=null;return;}
  if (t.id === 'statsStart') { S.stats.customStart = Number(t.value) || 1; render(); return; }
  if (t.id === 'statsEnd') { S.stats.customEnd = Number(t.value) || 90; render(); return; }
  if(t.id==='officialStatsMetric'){S.stats.officialMetric=t.value;render();return;}
  if(t.id==='officialStatsPlatform'){S.stats.officialPlatform=t.value;render();return;}
  if(t.id==='officialStatsStart'){S.stats.officialStart=t.value;render();return;}
  if(t.id==='officialStatsEnd'){S.stats.officialEnd=t.value;render();return;}
  if(t.id==='statsPeriod'){S.stats.period=t.value;render();return;}
  if(t.id==='statsMetric'&&Object.hasOwn(METRICS,t.value)){S.stats.metric=t.value;render();return;}
  if(t.id==='statsSort'){S.stats.sort=t.value;render();return;}
  if (t.id === 'statsPlatform') { S.stats.platform = t.value; render(); return; }
  if (t.id === 'statsFormat') { S.stats.format = t.value; render(); return; }
  if (t.id === 'calNetwork') { S.calendar.network = t.value; render(); return; }
  if (t.id === 'calFormat') { S.calendar.format = t.value; render(); return; }
  if (t.id === 'connMonitorInterval') { void changeMonitorInterval(t.value); return; }
  if (t.id === 'connAlertStatus') { connPanel.alertStatus = t.value; render(); return; }
  if (t.id === 'connAlertProvider') { connPanel.alertProvider = t.value; render(); return; }
  const [k, v] = (t.dataset?.action ?? '').split(':');
  if (k === 'pause') {
    const selected = t.checked;
    updatePause(v === 'all' ? 'global' : 'channel', v === 'all' ? null : v, selected).then(() => {
      if (v === 'all') S.pausedAll = selected;
      else selected ? S.pausedChan.add(v) : S.pausedChan.delete(v);
      S.apiError = null; render();
    }).catch(error => { S.apiError = mensajeDe(error.code); render(); });
  }
  if (k === 'local-agent-model') { void executeLocalAgentAction('select_model', v, { modelId: t.value }); return; }
  if (k === 'local-agent-profile') { void executeLocalAgentAction('select_profile', v, { profileId: t.value }); return; }
  if (k === 'improvement-state') { S.contentImprovements.set(v, t.value); render(); return; }
  if (k === 'ai' && Object.hasOwn(S.ai, v)) S.ai[v] = t.checked;
  if (k === 'consent') { cs().consent = t.checked; render(); }
  if (k === 'zernio-consent') { void runZernioAction({ action: 'consent', tempStorageConsent: t.checked }).then(r => { zernioState.status = r.zernio; return refreshZernioPanel(S.channelId); }).catch(err => { showConnToast('Zernio: ' + (err.code ?? 'ERROR'), 'error'); render(); }); }
  else if (k === 'schedule-accept') { const a=cs().autoSchedule; if(a){a.accepted=t.checked;render();} }
  else if(t.id==='autoScheduleDate'){const c=cs();if(c.autoSchedule&&validDate(t.value))setScheduleDate(c,t.value);}
  else if(t.id==='scheduleCopyLength'){const s4=cs().autoSchedule;if(s4){s4.copyLength=['express','balanced','detailed'].includes(t.value)?t.value:'balanced';}}
  else if(t.id==='labPieceKey'){labState.pieceKey=t.value;labState.preflight=null;labState.recognition=null;render();}
  else if(t.id==='labTestType'){labState.testType=t.value;render();}
  else if(t.id==='labCopyMode'){labState.copyMode=t.value;render();}
  else if(t.id==='labScheduleMode'){labState.scheduleMode=t.value;labState.preflight=null;render();}
  else if(t.id==='labVisibility'){labState.visibility=t.value;labState.preflight=null;render();}
  else if(t.id==='labDate'){labState.customDate=t.value;labState.preflight=null;}
  else if(t.id==='labTime'){labState.customTime=t.value;labState.preflight=null;}
  else if(t.id==='labYtKids'){labState.audienceMadeForKids=t.checked;labState.preflight=null;}
  else if(t.id==='labYtSynthetic'){labState.containsSyntheticMedia=t.checked;labState.preflight=null;}
  else if(t.id==='labYtAckDecl'){labState.declarationsConfirmed=t.checked;labState.preflight=null;render();}
  else if(t.id==='labAllowNoSrt'){labState.allowWithoutSrtForLab=t.checked;labState.preflight=null;render();}
  else if(t.dataset?.yt){const s4=cs().autoSchedule;if(s4&&!s4.busy){s4.yt[t.dataset.yt]=t.value;s4.accepted=false;render();}}
  else if(t.id==='aiMaxUsd'){const s3=cs().autoSchedule,n=Number(t.value);if(s3&&Number.isFinite(n)&&n>=0&&n<=500){s3.budget.maxUsd=n;s3.aiAuthorized=null;}}
  else if(t.dataset?.edit){const c=cs(),s2=c.autoSchedule;const [rowId,field]=t.dataset.edit.split('|');if(s2&&!s2.abort&&!s2.remote.size&&(!s2.busy||field==='time'||field==='date')){const e={...(s2.edits.get(rowId)??{})};if(t.value.trim())e[field]=t.value;else delete e[field];if(Object.keys(e).length)s2.edits.set(rowId,e);else s2.edits.delete(rowId);if(field==='date'||field==='time')s2.scheduleMode='manual';else s2.open.add(rowId+'|edit');s2.accepted=false;render();}}
});
document.addEventListener('input', (e) => {
  if(e.target.id==='labTitle'){labState.title=e.target.value;return;}
  if(e.target.id==='labDescription'){labState.description=e.target.value;return;}
  if(e.target.dataset?.sourceNote!==undefined){const s=cs().autoSchedule;if(s){s.sourceNotes??=new Map();s.sourceNotes.set(e.target.dataset.sourceNote,e.target.value);}return;}
  if (e.target.id === 'statsSearch') { S.stats.query = e.target.value; render(); }
  if (e.target.id === 'calSearch') { S.calendar.query = e.target.value; render(); }
});
const showChartTip = (el, ev) => {
  if (!el?.dataset?.chartPoint) return;
  const shell = el.closest('[data-chart-shell]'); if (!shell) return;
  const d = el.dataset;
  const text = `${d.series} · ${d.label}: ${d.metric} ${d.value} ${d.unit ?? ''} · participación ${d.share ?? 'N/D'} · variación ${d.delta ?? 'N/D'} (${d.diff ?? 'N/D'}) · ${d.period ?? 'DEMO'}`;
  const tip = shell.querySelector('.chart-tooltip'); if (tip) tip.textContent = text;
  const fl = document.querySelector(`.chart-float[data-shell-id="${shell.dataset.chartShell}"]`) ?? shell.querySelector('.chart-float');
  if (fl) {
    fl.dataset.shellId = shell.dataset.chartShell;
    if (fl.parentElement !== document.body) document.body.appendChild(fl);
    fl.innerHTML = `<strong>${esc(d.series)}</strong><span>${esc(d.metric)}: ${esc(d.value)} ${esc(d.unit ?? '')}</span><span>Participación: ${esc(d.share ?? 'N/D')}</span><span>Variación: ${esc(d.delta ?? 'N/D')} · Diferencia: ${esc(d.diff ?? 'N/D')}</span><small>${esc(d.label)}${d.format ? ' · ' + esc(d.format) : ''} · ${esc(d.period ?? 'DEMO')}</small>`;
    fl.hidden = false;
    const pr = el.getBoundingClientRect();
    const cx = Number.isFinite(ev?.clientX) ? ev.clientX : pr.left + pr.width / 2;
    const cy = Number.isFinite(ev?.clientY) ? ev.clientY : pr.top + pr.height / 2;
    const w = fl.offsetWidth, h = fl.offsetHeight, margin = 8;
    const x = Math.max(margin + w / 2, Math.min(innerWidth - margin - w / 2, cx));
    const above = cy - h - 12;
    const y = above >= margin ? above : cy + 14;
    fl.style.setProperty('--fx', x + 'px');
    fl.style.setProperty('--fy', Math.max(margin, Math.min(innerHeight - h - margin, y)) + 'px');
    const placed = fl.getBoundingClientRect();
    if (placed.left < margin) fl.style.setProperty('--fx', x + (margin - placed.left) + 'px');
    else if (placed.right > innerWidth - margin) fl.style.setProperty('--fx', x - (placed.right - (innerWidth - margin)) + 'px');
    const placedY = fl.getBoundingClientRect();
    if (placedY.top < margin) fl.style.setProperty('--fy', margin + 'px');
    else if (placedY.bottom > innerHeight - margin) fl.style.setProperty('--fy', Math.max(margin, innerHeight - placedY.height - margin) + 'px');
  }
};
const hideChartTips = () => document.querySelectorAll('.chart-float').forEach((f) => { f.hidden = true; });
document.addEventListener('mouseover', (e) => showChartTip(e.target.closest?.('[data-chart-point]'), e));
document.addEventListener('focusin', (e) => showChartTip(e.target.closest?.('[data-chart-point]'), e));
document.addEventListener('focusout', (e) => { if (!e.relatedTarget?.closest?.('[data-chart-point]')) hideChartTips(); });
document.addEventListener('click', (e) => showChartTip(e.target.closest?.('[data-chart-point]'), e));
document.addEventListener('mouseout', (e) => { if (!e.target.closest?.('[data-chart-point]')) hideChartTips(); });
window.addEventListener('resize', hideChartTips);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { S.media.lightbox = false; document.querySelectorAll('.chart-tooltip').forEach((t) => { t.textContent = 'Pasa el cursor, toca o enfoca un punto para ver el detalle.'; }); hideChartTips(); if (current() === 'vista-previa') render(); } });
document.addEventListener('dragstart', (e) => { const card = e.target.closest?.('[data-drag-id]'); if (card) e.dataTransfer.setData('text/plain', card.dataset.dragId); });
document.addEventListener('dragover', (e) => { if (e.target.closest?.('[data-kanban-col]')) e.preventDefault(); });
document.addEventListener('drop', (e) => { const col = e.target.closest?.('[data-kanban-col]'); if (!col) return; e.preventDefault(); const id = e.dataTransfer.getData('text/plain'); const item = editorialItems().find((i) => i.id === id); const verdict = proposalMoveAllowed(item?.proposal ?? item?.state, col.dataset.kanbanCol); S.calendar.message = verdict.reason; if (verdict.ok && item?.demo) S.calendar.proposal.set(id, col.dataset.kanbanCol); render(); });
window.addEventListener('hashchange', () => { nav.classList.remove('open'); document.getElementById('menuBtn').setAttribute('aria-expanded', 'false'); render(); window.scrollTo(0, 0); main.focus(); if(WORKFLOW_ROUTES.has(current())&&!cs().autoSchedule?.busy)void refreshWorkflowGate(); if (current() === 'historial') refreshServer(); if(current()==='ia'&&!aiLocal.busy){void aiConnectionAction('status');void refreshConnectionsPanel();void refreshLocalAgents();void refreshEditorialBatch();void refreshBrainChannelAnalysisUi();} if(current()==='calendario'){void refreshEditorialBatch();void refreshOwnerAuthStatus();} if(['configuracion','laboratorio'].includes(current()))void refreshOwnerAuthStatus(); if(current()==='dashboard'){void refreshLocalAgents();void refreshEditorialBatch();void refreshBrainChannelAnalysisUi();} if(current()==='redes')void refreshSavedAccounts(); if(['canales','dashboard','estadisticas'].includes(current()))void refreshRealBrands();if(current()==='canales'&&!brandState.officialMode)void refreshLocalProfiles(); });
document.getElementById('menuBtn').onclick = (e) => { const o = nav.classList.toggle('open'); e.currentTarget.setAttribute('aria-expanded', String(o)); };
const root = document.documentElement;
const themeQuery = matchMedia('(prefers-color-scheme: light)');
function applyTheme(mode) {
  const effective = mode === 'auto' ? (themeQuery.matches ? 'light' : 'dark') : mode;
  root.dataset.theme = effective;
  root.dataset.themeMode = mode;
  document.querySelectorAll('[data-theme-choice]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.themeChoice === mode)));
}
let themeMode = 'auto';
try { const t = localStorage.getItem('theme'); if (t === 'light' || t === 'dark' || t === 'auto') themeMode = t; } catch { /* sin almacenamiento */ }
applyTheme(themeMode);
document.querySelectorAll('[data-theme-choice]').forEach((b) => { b.onclick = () => { themeMode = b.dataset.themeChoice; applyTheme(themeMode); try { localStorage.setItem('theme', themeMode); } catch { /* ignorar */ } }; });
document.querySelectorAll('[data-lang-choice]').forEach((b) => { b.onclick = () => { const nextLang = normalizeLanguage(b.dataset.langChoice); prefs.language = nextLang; setLanguage(nextLang); try { persistLocalPrefs({ calendarView: prefs.calendarView, showDemo: prefs.showDemo, language: prefs.language, timezone: prefs.timezone }); } catch { /* ignorar */ } applyTopbarI18n(); render(); }; });
themeQuery.addEventListener?.('change', () => { if (themeMode === 'auto') applyTheme('auto'); });
document.addEventListener('visibilitychange', () => document.body.classList.toggle('is-hidden', document.hidden));
render();
startLiveCounters();
// Consult only the local snapshot; external API requests are scheduled by the backend.
const overviewTimer=setInterval(()=>{if(!document.hidden&&['redes','ia'].includes(current())&&!accountCheckOpen&&!aiLocal.open&&!accountCheckBusy&&!aiLocal.busy&&!connPanel.monitorBusy&&!connPanel.busyProviders.size)void refreshConnectionsPanel();},10000);
window.addEventListener('pagehide',()=>clearInterval(overviewTimer),{once:true});
void refreshWorkflowGate();
const gateTimer=setInterval(()=>{if(!document.hidden&&WORKFLOW_ROUTES.has(current())&&!cs().autoSchedule?.busy)void refreshWorkflowGate();},10000);window.addEventListener('pagehide',()=>clearInterval(gateTimer),{once:true});
refreshServer(); // consulta canales, capacidades y publicaciones del backend de simulación
void refreshRealBrands({ syncActive: true });
if(current()==='ia'){void aiConnectionAction('status');void refreshConnectionsPanel();void refreshLocalAgents();void refreshEditorialBatch();void refreshBrainChannelAnalysisUi();}
if(current()==='calendario')void refreshEditorialBatch();
if(current()==='dashboard'){void refreshLocalAgents();void refreshEditorialBatch();void refreshBrainChannelAnalysisUi();}
if(current()==='redes')void refreshSavedAccounts();
void refreshOwnerAuthStatus();
void refreshLocalProfiles();
