import { checkProfile, PROFILES } from './mp4probe.js';
// Simulador de publicación: sin red, sin credenciales, sin multimedia. Modo simulación es el predeterminado.
export const ESTADOS = {
  prepared: 'Preparado',
  awaiting_transfer: 'Pendiente de transferencia',
  transferred: 'Transferido',
  remote_scheduled: 'Programado (remoto)',
  publication_pending: 'Publicación pendiente',
  published_confirmed: 'Publicado (confirmado)',
  action_required: 'Requiere acción',
  blocked: 'Bloqueado',
  error: 'Error',
};
// Instagram no tiene fecha futura nativa: nunca pasa por "remote_scheduled".
export const PIPELINES = {
  fb: ['prepared', 'awaiting_transfer', 'transferred', 'remote_scheduled', 'published_confirmed'],
  ig: ['prepared', 'awaiting_transfer', 'transferred', 'publication_pending', 'published_confirmed'],
};
export const TERMINAL = new Set(['published_confirmed', 'action_required', 'blocked', 'error']);
export const QUOTAS = { fb: 30, ig: 50 }; // IG: valor conservador hasta consultar content_publishing_limit
// La cuota se consume al enviar a Meta: FB al programar/publicar el Reel; IG en media_publish.
const GATE = { fb: 'remote_scheduled', ig: 'published_confirmed' };
const CONSUMED = { fb: new Set(['remote_scheduled', 'published_confirmed']), ig: new Set(['published_confirmed']) };
const H = 3600e3, MIN = 60e3, DAY = 24 * H;

export const platformOf = (target) => (target.startsWith('ig') ? 'ig' : 'fb');
export const idempotencyKey = (channelId, target, file) => `${channelId}|${target}|${file}`;

/**
 * Ventana de un contenedor IG. El contenedor caduca a las 24 h; el contrato de Codex
 * (`instagramContainerDeadline`) deja un margen de seguridad de 4 h: se publica antes de creación + 20 h.
 * No hay espera mínima: en cuanto está FINISHED y llega la hora, se puede publicar.
 * (Corrección: una versión anterior interpretaba "margen 4 h" como espera mínima de 4 h tras crearlo.)
 */
export function igWindow(createdAt) {
  return { to: createdAt + 20 * H, expiresAt: createdAt + 24 * H };
}
/** Holgura supuesta para que el contenedor llegue a FINISHED antes de la hora de publicar (pendiente de prueba real). */
export const IG_PROCESSING_MARGIN_MIN = 15;
/** Para publicar en `publishAt`, el archivo debe transferirse entre publishAt-20 h y publishAt-holgura (estimación configurable, no garantía). */
export function igTransferWindow(publishAt, marginMin = IG_PROCESSING_MARGIN_MIN) {
  if (!Number.isFinite(marginMin) || marginMin < 0 || marginMin >= 20 * 60) throw new RangeError('holgura inválida (0 ≤ min < 1200)');
  return { from: publishAt - 20 * H, to: publishAt - marginMin * MIN };
}
export function igDecision(createdAt, now, containerStatus) {
  const w = igWindow(createdAt);
  if (containerStatus === 'ERROR') return 'error';
  if (now >= w.expiresAt || containerStatus === 'EXPIRED') return 'expirado';
  if (containerStatus !== 'FINISHED') return now >= w.to ? 'blocked' : 'esperar';
  return now < w.to ? 'publicar' : 'blocked'; // Codex: publicar solo mientras now < deadline
}

// ---- Contrato con Codex (feature/core a86caa5: contracts/integrations.d.ts) ----
const CONTRACT = { fb_reel: ['facebook', 'reel'], ig_reel: ['instagram', 'reel'], fb_fotos: ['facebook', 'photos'], ig_carrusel: ['instagram', 'photos'] };
export const toContract = (target) => { const [platform, format] = CONTRACT[target]; return { platform, format }; };
/** Entrada canónica para el digest carrusel v1 compartido con el backend. */
export const combineDigestsInput = (digests) => `mr-autopost:carousel:v1\n${digests.length}\n${digests.join('\n')}`;
// Ruta de transferencia por destino (decisión del integrador): Meta por relevo en memoria acotada, solo tras demostrar ausencia de
// spool/buffering a disco y sin token permanente en el navegador; imágenes/carrusel de IG manual oficial hasta ruta autorizada.
export const RUTA = { fb_reel: 'relevo', ig_reel: 'relevo', fb_fotos: 'relevo', ig_carrusel: 'manual' };

/** Motivos por los que "Procesar y programar" no puede ejecutarse. Códigos = los del contrato de Codex (o INPUT_ERRORS, local de la UI). */
export function processBlockers({ rec, paused, channel, consent }) {
  const b = [];
  if (!rec?.ok) b.push('INPUT_ERRORS');
  if (paused) b.push('PAUSED');
  if (!channel?.cuentas) b.push('OAUTH_NOT_READY');
  if (!consent) b.push('CONSENT_REQUIRED');
  return b;
}
/** Ventana de programación nativa de Facebook: >10 min; Reels ≤29 días, feed/fotos ≤75 días (según páginas oficiales). */
export function fbWindowCheck(whenMs, nowMs, kind) {
  const max = (kind === 'reel' ? 29 : 75) * DAY;
  if (whenMs - nowMs <= 10 * MIN) return { ok: false, motivo: 'Debe estar a más de 10 minutos en el futuro.' };
  if (whenMs - nowMs > max) return { ok: false, motivo: `Supera el máximo de ${kind === 'reel' ? 29 : 75} días.` };
  return { ok: true };
}
export const quotaLeft = (platform, used) => Math.max(0, QUOTAS[platform] - used);
export const quotaUsed = (jobs, platform) => jobs.filter((j) => platformOf(j.target) === platform && CONSUMED[platform].has(j.state)).length;

/** Plan de trabajos desde el reconocimiento. Un trabajo por destino y archivo. Idempotente por clave. */
export function buildPlan(rec, channel, { manualImages = true } = {}) {
  const jobs = [];
  // Resultado de la inspección del MP4 por perfil oficial: incumple → bloqueado; no verificable → requiere acción (nunca se asume que cumple).
  // `bloqueoLocal` marca estos trabajos: el servidor de simulación no conoce el MP4, así que no se le envían.
  const probed = (target, item) => {
    if (!item?.probe) return {};
    const r = checkProfile(item.probe, target);
    if (r.estado === 'violacion') return { state: 'blocked', bloqueoLocal: 'mp4', nota: `El MP4 no cumple el perfil de ${PROFILES[target].nombre}: ${r.motivos[0]}`, motivos: r.motivos };
    if (r.estado === 'no_verificable') return { state: 'action_required', bloqueoLocal: 'mp4', nota: `No se pudo verificar el MP4 (${r.motivos[0]}). Revísalo antes de publicar.` };
    return {};
  };
  // La clave local usa el digest si existe (como el contrato: la identidad es el contenido, no el nombre); la clave real la calcula el backend con HMAC.
  const push = (target, file, extra = {}) => jobs.push({ id: `${jobs.length + 1}`, key: idempotencyKey(channel.id, target, extra.digest ?? file), channel: channel.id, target, file, state: 'prepared', ruta: RUTA[target], bytes: extra.bytes ?? 0, ...toContract(target), ...extra });
  for (const v of rec.videos) { push('fb_reel', v.name, { digest: v.digest, bytes: v.size, ...probed('fb_reel', v) }); push('ig_reel', v.name, { digest: v.digest, bytes: v.size, ...probed('ig_reel', v) }); }
  if (rec.carouselVideo) { const c = rec.carouselVideo, d = c.digest; push('fb_reel', c.name, { nota: 'Reel del carrusel', digest: d, bytes: c.size, ...probed('fb_reel', c) }); push('ig_reel', c.name, { nota: 'Reel del carrusel', digest: d, bytes: c.size, ...probed('ig_reel', c) }); }
  if (rec.images.length) {
    const imgBytes = rec.images.reduce((n, i) => n + (i.size ?? 0), 0);
    const validV1=rec.images.length===10&&rec.images.every((i,n)=>i.order===n+1);
    const extra=validV1?{}:{state:'action_required',bloqueoLocal:'carousel_size',nota:'Lote de '+rec.images.length+' imágenes preparado. El contrato de transferencia actual requiere 10; revisar destino antes de enviar.'};
    const label=validV1?'001–010':'Carrusel · '+rec.images.length+' imágenes';
    push('fb_fotos', label, { digest: rec.imagesDigest, bytes: imgBytes,...extra });
    // IG exige image_url pública → sin ruta Zero Storage → manual en Meta Business Suite.
    push('ig_carrusel', label, { digest: rec.imagesDigest, bytes: imgBytes, ...(manualImages ? { state: 'action_required', nota: 'Manual en Meta Business Suite: la API exige URL pública (Zero Storage).' } : {}),...extra });
  }
  const seen = new Set();
  return jobs.filter((j) => (seen.has(j.key) ? false : seen.add(j.key)));
}
/** Conserva el progreso de trabajos ya existentes con la misma clave (reprocesar no duplica ni reinicia). */
export function mergePlan(plan, existing) {
  const old = new Map(existing.map((j) => [j.key, j]));
  return plan.map((j) => old.get(j.key) ?? j);
}

/** Avanza un trabajo un paso. ctx: {paused:boolean, quota:{fb,ig}} */
export function advance(job, ctx = {}) {
  if (TERMINAL.has(job.state)) return job;
  if (ctx.paused) return job.nota === 'En pausa' ? job : { ...job, nota: 'En pausa' };
  const p = platformOf(job.target), steps = PIPELINES[p], next = steps[steps.indexOf(job.state) + 1];
  if (!next) return job;
  if (next === GATE[p] && (ctx.quota?.[p] ?? 1) <= 0) return { ...job, state: 'blocked', nota: 'Cuota de 24 h agotada' };
  return { ...job, state: next, nota: undefined };
}
/** ¿Queda algún trabajo que pueda avanzar? (permite parar el temporizador y no gastar CPU) */
export const hasAdvanceable = (jobs, paused) => !paused && jobs.some((j) => !TERMINAL.has(j.state));

/** Distribuye trabajos sin saturar: máx. 3 por día, horas fijas en America/Lima (UTC-5, sin DST). */
export const LIMA_HOURS = [13, 19, 21];
export function schedule(jobs, startMs, { igMarginMin = IG_PROCESSING_MARGIN_MIN } = {}) {
  const day0 = new Date(startMs); day0.setUTCHours(0, 0, 0, 0);
  return jobs.map((j, i) => {
    const when = day0.getTime() + (1 + Math.floor(i / LIMA_HOURS.length)) * DAY + (LIMA_HOURS[i % LIMA_HOURS.length] + 5) * H;
    const extra = platformOf(j.target) === 'ig' ? { transfer: igTransferWindow(when, igMarginMin) } : { ventana: fbWindowCheck(when, startMs, j.target === 'fb_reel' ? 'reel' : 'feed') };
    return { ...j, when, ...extra };
  });
}
/**
 * Un ciclo de simulación para TODOS los trabajos de un canal. La cuota se descuenta trabajo a trabajo dentro del ciclo
 * (si no, varios trabajos pasarían a la vez con la misma cuota y la superarían). Devuelve el mismo array si nada cambió.
 */
export function tickJobs(jobs, { paused = false } = {}) {
  const used = { fb: quotaUsed(jobs, 'fb'), ig: quotaUsed(jobs, 'ig') };
  let changed = false;
  const next = jobs.map((j) => {
    const p = platformOf(j.target);
    const n = advance(j, { paused, quota: { [p]: quotaLeft(p, used[p]) } });
    if (n !== j) changed = true;
    if (!CONSUMED[p].has(j.state) && CONSUMED[p].has(n.state)) used[p]++;
    return n;
  });
  return changed ? next : jobs;
}
/** `completado` solo si TODO está publicado y confirmado; un manual pendiente o un bloqueo NO es "completado" (aunque ya no avance). */
export function summarize(jobs) {
  const c = {}; for (const j of jobs) c[j.state] = (c[j.state] ?? 0) + 1;
  const pendientes = jobs.filter((j) => ['action_required', 'blocked', 'error'].includes(j.state)).length;
  return { total: jobs.length, porEstado: c, completado: jobs.length > 0 && jobs.every((j) => j.state === 'published_confirmed'), finalizado: jobs.every((j) => TERMINAL.has(j.state)), pendientes };
}
