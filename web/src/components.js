// Componentes reutilizables: funciones puras que devuelven HTML (todo texto dinámico se escapa).
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export const badge = (texto, tono = 'neutral') => `<span class="badge badge--${esc(tono)}">${esc(texto)}</span>`;

const TONO_ESTADO = { published_confirmed: 'ok', remote_scheduled: 'info', transferred: 'info', publication_pending: 'info', awaiting_transfer: 'warn', prepared: 'neutral', action_required: 'warn', blocked: 'bad', error: 'bad' };
export const estadoBadge = (estado, etiqueta) => badge(etiqueta ?? estado, TONO_ESTADO[estado] ?? 'neutral');
export const TONO_CAP = { compatible: 'ok', condicionado: 'warn', no_compatible: 'bad', pendiente: 'neutral' };

export const card = (titulo, cuerpo, { acciones = '', clase = '' } = {}) =>
  `<section class="card ${esc(clase)}"><header class="card__head"><h2>${esc(titulo)}</h2>${acciones}</header><div class="card__body">${cuerpo}</div></section>`;

export const kpi = (etiqueta, valor, nota = '') => `<div class="kpi"><span class="kpi__v">${esc(valor)}</span><span class="kpi__l">${esc(etiqueta)}</span>${nota ? `<span class="kpi__n">${esc(nota)}</span>` : ''}</div>`;

// Iconos SVG en línea (solo lista cerrada; el texto del botón siempre se escapa).
const BTN_ICONS = {
  upload: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v10m0-10L8 7m4-4 4 4M5 15v4h14v-4"/></svg>',
  calendar: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 6h14v13H5zM5 10h14M8 4v4m8-4v4"/></svg>',
  left: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
  right: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>',
  check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12l5 5 9-11"/></svg>',
  x: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
};

export const button = (texto, { id = '', variante = 'secondary', accion = '', disabled = false, icon = '' } = {}) =>
  `<button type="button" class="btn btn--${esc(variante)}" ${id ? `id="${esc(id)}"` : ''} ${accion ? `data-action="${esc(accion)}"` : ''} ${disabled ? 'disabled' : ''}>${BTN_ICONS[icon] ?? ''}${esc(texto)}</button>`;

export const toggle = (id, etiqueta, activo, accion) =>
  `<label class="toggle"><input type="checkbox" id="${esc(id)}" data-action="${esc(accion)}" ${activo ? 'checked' : ''}><span class="toggle__ui" aria-hidden="true"></span><span>${esc(etiqueta)}</span></label>`;

export const table = (cabeceras, filas, clase = '') =>
  `<div class="table-wrap"><table class="${esc(clase)}"><thead><tr>${cabeceras.map((h) => `<th scope="col">${esc(h)}</th>`).join('')}</tr></thead><tbody>${filas.map((f) => `<tr>${f.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;

export const empty = (texto) => `<div class="empty"><span class="empty__mark" aria-hidden="true">◇</span><p>${esc(texto)}</p></div>`;
export const notice = (texto, tono = 'info') => `<div class="notice notice--${esc(tono)}" role="note">${esc(texto)}</div>`;

export const progress = (valor, max) => `<progress class="progress" value="${Number(valor) || 0}" max="${Number(max) || 1}"></progress>`;

const num = (n) => Number(n).toLocaleString('es-PE');

const pct = (part, total) => total > 0 ? (part / total * 100).toFixed(2).replace('.', ',') + ' %' : 'N/D';
const diffText = (cur, prev) => Number.isFinite(prev) ? ((cur - prev >= 0 ? '+' : '') + num(cur - prev)) : 'N/D';
const pointAttrs = ({ series, label, metric, value, share, delta, diff, unit, period, format }) =>
  `tabindex="0" aria-label="${esc(series)} · ${esc(label)} · ${esc(metric)}: ${num(value)} ${esc(unit)}" data-chart-point="1" data-series="${esc(series)}" data-label="${esc(label)}" data-metric="${esc(metric)}" data-value="${num(value)}" data-share="${esc(share)}" data-delta="${esc(delta)}" data-diff="${esc(diff)}" data-unit="${esc(unit)}" data-period="${esc(period)}" data-format="${esc(format ?? '')}"`;
const chartShell = (id, inner, summary) => `<div class="chart-shell" data-chart-shell="${esc(id)}"><div class="chart-float" role="tooltip" hidden></div>${inner}<p class="chart-tooltip sr" role="status">Pasa el cursor, toca o enfoca un punto para ver el detalle.</p><p class="chart-summary">${esc(summary)}</p></div>`;


export function barChart(series, etiquetas, { id = 'weekly', hidden = new Set(), keys = [], unit = 'reproducciones', metric = 'Reproducciones', period = 'Últimas 6 semanas · DEMO', format = 'Reels y videos' } = {}) {
  const names = Object.keys(series), W = 720, H = 280, pad = 48, base = H - 40, top = 22;
  const keyOf = (n, i) => keys[i]?.key ?? n.toLowerCase();
  const visible = names.filter((n, i) => !hidden.has(keyOf(n, i)));
  const max = Math.max(...visible.flatMap((n) => series[n]), 1);
  const group = (W - pad * 2) / etiquetas.length, bw = Math.max(8, group / (Math.max(visible.length, 1) + 1));
  const grid = [0, .25, .5, .75, 1].map((f) => `<line class="chart-grid" x1="${pad}" x2="${W - pad}" y1="${(base - f * (base - top)).toFixed(1)}" y2="${(base - f * (base - top)).toFixed(1)}"/><text class="axis" x="2" y="${(base - f * (base - top) + 4).toFixed(1)}">${num(Math.round(f * max))}</text>`).join('');
  const bars = etiquetas.map((e, i) => {
    const weekTotal = visible.reduce((a, n) => a + series[n][i], 0);
    return visible.map((n, k) => {
      const si = names.indexOf(n), v = series[n][i], prev = series[n][i - 1];
      const h = (v / max) * (base - top), x = pad + i * group + k * bw;
      return `<rect class="bar bar--${si} chart-point" ${pointAttrs({ series: n, label: `Semana ${e}`, metric, value: v, share: pct(v, weekTotal), delta: formatDelta(v, prev), diff: diffText(v, prev), unit, period, format })} x="${x.toFixed(1)}" y="${(base - h).toFixed(1)}" width="${(bw - 3).toFixed(1)}" height="${h.toFixed(1)}" rx="4"/>`;
    }).join('') + `<text x="${(pad + i * group + group / 2 - 10).toFixed(1)}" y="${H - 12}" class="axis">${esc(e)}</text>`;
  }).join('');
  const legend = names.map((n, i) => `<button type="button" class="legend-toggle ${hidden.has(keyOf(n, i)) ? 'is-off' : ''}" data-action="chart-toggle:${esc(keyOf(n, i))}" aria-pressed="${hidden.has(keyOf(n, i)) ? 'false' : 'true'}"><i class="sw sw--${i}"></i>${esc(n)}</button>`).join('');
  const summary = visible.length ? visible.map((n) => `${n}: ${num(series[n].reduce((a, b) => a + b, 0))}`).join(' · ') : 'Sin series visibles.';
  return chartShell(id, `<div class="legend legend--buttons">${legend}</div><svg class="chart chart--interactive" viewBox="0 0 ${W} ${H}" role="img" aria-label="Evolución semanal de ${esc(metric)} de demostración. ${esc(summary)}">${grid}${bars}</svg>`, summary);
}

export function lineChart(values, etiquetas, label = 'Evolución de demostración', { id = 'trend', unit = 'reproducciones', metric = 'Reproducciones', period = 'Últimas 6 semanas · DEMO' } = {}) {
  const W = 720, H = 280, pad = 48, base = H - 40, top = 22, observed = values.filter(Number.isFinite), max = observed.length ? Math.max(...observed) : 1, min = observed.length ? Math.min(...observed) : 0;
  const total = values.reduce((a, b) => a + b, 0), avg = values.length ? total / values.length : 0;
  const x = (i) => pad + (i / Math.max(1, values.length - 1)) * (W - pad * 2);
  const y = (v) => base - ((v - min) / Math.max(1, max - min)) * (base - top);
  const pts = values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const dots = values.map((v, i) => `<circle class="chart-dot chart-point" ${pointAttrs({ series: label, label: `Semana ${etiquetas[i] ?? ''}`, metric, value: v, share: pct(v, total), delta: formatDelta(v, values[i - 1]), diff: diffText(v, values[i - 1]), unit, period })} cx="${x(i).toFixed(1)}" cy="${y(v).toFixed(1)}" r="5"/>`).join('');
  const labels = etiquetas.map((e, i) => `<text class="axis" x="${(x(i) - 10).toFixed(1)}" y="${H - 12}">${esc(e)}</text>`).join('');
  const grid = [0, .5, 1].map((f) => `<line class="chart-grid" x1="${pad}" x2="${W - pad}" y1="${(base - f * (base - top)).toFixed(1)}" y2="${(base - f * (base - top)).toFixed(1)}"/><text class="axis" x="2" y="${(base - f * (base - top) + 4).toFixed(1)}">${num(Math.round(min + f * (max - min)))}</text>`).join('');
  const summary = `Máximo ${num(max)} · Mínimo ${num(min)} · Promedio ${num(Math.round(avg))} · Variación ${formatDelta(values[values.length - 1], values[0])}`;
  return chartShell(id, `<svg class="chart chart--interactive" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}. ${esc(summary)}"><defs><linearGradient id="lineFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7C5CFF" stop-opacity=".34"/><stop offset="1" stop-color="#22D3EE" stop-opacity=".03"/></linearGradient></defs>${grid}<polygon class="chart-area" points="${pad},${base} ${pts} ${W - pad},${base}"/><polyline class="chart-line" points="${pts}"/>${dots}${labels}</svg>`, summary);
}

export function donutChart(rows) {
  const total = rows.reduce((a, r) => a + r.value, 0) || 1;
  let offset = 25;
  const circles = rows.map((r, i) => {
    const len = (r.value / total) * 100;
    const c = `<circle class="donut donut--${i} chart-point" ${pointAttrs({ series: r.label, label: 'Distribución por tipo', metric: 'Reproducciones', value: r.value, share: pct(r.value, total), delta: 'N/D', diff: 'N/D', unit: 'reproducciones', period: 'Periodo DEMO' })} cx="70" cy="70" r="52" stroke-dasharray="${len.toFixed(1)} ${(100 - len).toFixed(1)}" stroke-dashoffset="${offset.toFixed(1)}"/>`;
    offset -= len;
    return c;
  }).join('');
  const legend = rows.map((r, i) => `<li><i class="sw sw--${i}"></i>${esc(r.label)} <strong>${num(r.value)}</strong> · ${esc(pct(r.value, total))}</li>`).join('');
  return chartShell('donut', `<div class="donut-wrap"><svg class="donut-svg" viewBox="0 0 140 140" role="img" aria-label="Distribución de demostración">${circles}<text class="donut-total" x="70" y="76" text-anchor="middle">${num(total)}</text></svg><ul class="legend legend--stack">${legend}</ul></div>`, rows.map((r) => `${r.label}: ${pct(r.value, total)}`).join(' · '));
}

export function heatmap(rows, cols) {
  const head = `<span></span>${cols.map((c) => `<span>${esc(c)}</span>`).join('')}`;
  const body = rows.map((r) => `<span>${esc(r.label)}</span>${r.values.map((v, ci) => `<span class="heat heat--${Math.max(0, Math.min(4, Math.round(v)))} chart-point" ${pointAttrs({ series: 'Interacción', label: `${cols[ci]} ${r.label}`, metric: 'Intensidad de interacción', value: v, share: 'N/D', delta: 'N/D', diff: 'N/D', unit: 'nivel DEMO', period: 'Semana DEMO' })}></span>`).join('')}`).join('');
  return chartShell('heatmap', `<div class="heatmap" role="img" aria-label="Mapa de calor semanal de demostración">${head}${body}</div>`, 'Intensidad de interacción por día y hora (DEMO).');
}

export function platformBars(rows) {
  const total = rows.reduce((a, r) => a + r.value, 0) || 1;
  const max = Math.max(...rows.map((r) => r.value), 1);
  return `<div class="platform-bars">${rows.map((r, i) => `<div class="platform-row chart-point" ${pointAttrs({ series: r.label, label: 'Periodo DEMO', metric: 'Reproducciones', value: r.value, share: pct(r.value, total), delta: 'N/D', diff: 'N/D', unit: 'reproducciones', period: '90 días · DEMO' })}><span class="platform-name platform-name--${esc(r.key)}">${esc(r.label)}</span><svg class="platform-track" viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden="true"><rect class="platform-bg" width="100" height="8" rx="4"/><rect class="platform-fill platform-fill--${i}" width="${((r.value / max) * 100).toFixed(1)}" height="8" rx="4"/></svg><strong>${num(r.value)}</strong><span class="platform-share">${esc(pct(r.value, total))}</span></div>`).join('')}</div>`;
}

export function platformRows(rows, prevRows, series) {
  const totals = series.map((pl) => ({ ...pl, value: sumBy(rows, pl.key), prev: sumBy(prevRows, pl.key) }));
  const total = totals.reduce((a, r) => a + r.value, 0) || 1;
  const max = Math.max(...totals.map((r) => r.value), 1);
  const period = `Periodo seleccionado · DEMO`;
  return chartShell('platforms', `<div class="platform-rows">${totals.map((r, i) => `<div class="platform-row2 chart-point" ${pointAttrs({ series: r.label, label: 'Resumen del periodo', metric: 'Reproducciones', value: r.value, share: pct(r.value, total), delta: formatDelta(r.value, r.prev), diff: diffText(r.value, r.prev), unit: 'reproducciones', period })}><div class="platform-row2__head">${platformLogo(r.key, r.label)}<span class="platform-row2__name">${esc(r.label)}</span><strong>${num(r.value)}</strong>${deltaBadge(r.value, r.prev)}</div><svg class="platform-track platform-track--lg" viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden="true"><rect class="platform-bg" width="100" height="8" rx="4"/><rect class="platform-fill platform-fill--${i} platform-fill--anim" width="${((r.value / max) * 100).toFixed(1)}" height="8" rx="4"/></svg><small>Participación ${esc(pct(r.value, total))} del periodo</small></div>`).join('')}</div>`, totals.map((r) => `${r.label}: ${pct(r.value, total)}`).join(' · '));
}

export const flowSteps = (steps) => `<ol class="flow-steps">${steps.map((s, i) => `<li><span>${i + 1}</span><strong>${esc(s.title)}</strong><small>${esc(s.text)}</small></li>`).join('')}</ol>`;

export function agentOrbit(agents) {
  const nodes = agents.map((a, i) => `<div class="agent-node agent-node--${i}"><strong>${esc(a.nombre)}</strong><span>${esc(a.especialidad ?? a.estado)}</span>${badge(a.estado, a.estado.includes('posterior') ? 'warn' : 'neutral')}</div>`).join('');
  return `<div class="ai-orbit" role="img" aria-label="Núcleo de colaboración de agentes en demostración"><div class="ai-core"><span class="ai-core__cloud" aria-hidden="true"></span><strong>Núcleo editorial</strong><small>Revisión humana final</small></div>${nodes}<span class="orbit-ring orbit-ring--a" aria-hidden="true"></span><span class="orbit-ring orbit-ring--b" aria-hidden="true"></span></div>`;
}

export const stateRail = (steps, current) => `<ol class="state-rail">${steps.map((s, i) => `<li class="${i < current ? 'done' : i === current ? 'now' : ''}"><span></span>${esc(s)}</li>`).join('')}</ol>`;

export const previewCard = ({ plataforma, titulo, texto, hashtags, ia, tipo, portada }) =>
  `<article class="preview"><header>${badge(plataforma, plataforma === 'Facebook' ? 'info' : 'accent')} ${badge(tipo)} ${ia ? badge('Contenido generado con IA', 'warn') : ''}</header>
  <div class="preview__cover" aria-label="Portada"><span class="preview__play" aria-hidden="true">▶</span><strong>${esc(portada)}</strong><small>Previsualización · no es una publicación real</small></div>
  <h3>${esc(titulo)}</h3><p>${esc(texto)}</p><p class="tags">${hashtags.map((h) => esc(h)).join(' ')}</p></article>`;

// ---- Premium V4: analítica interactiva, identidad de plataformas y reglas de propuesta ----
export const percentChange = (current, previous) => {
  if (!Number.isFinite(current) || !Number.isFinite(previous) || previous === 0) return null;
  return ((current - previous) / Math.abs(previous)) * 100;
};
export const formatDelta = (current, previous) => {
  const d = percentChange(current, previous);
  if (d === null) return 'N/D';
  const sign = d > 0 ? '+' : '';
  return `${sign}${d.toFixed(1).replace('.', ',')} %`;
};
export const deltaBadge = (current, previous) => {
  const d = percentChange(current, previous);
  return badge(d === null ? 'N/D' : formatDelta(current, previous), d === null ? 'neutral' : d >= 0 ? 'ok' : 'bad');
};
export const periodSlice = (rows, period, custom = {}) => {
  if (!Array.isArray(rows)) return [];
  if (period === 'custom') {
    const start = Number(custom.start), end = Number(custom.end);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return [];
    return rows.slice(Math.max(0, start - 1), Math.min(rows.length, end));
  }
  const n = period === 'today' ? 1 : Number(period);
  if (!Number.isFinite(n) || n <= 0) return [];
  return rows.slice(-Math.min(rows.length, n));
};
export const previousSlice = (rows, period, custom = {}) => {
  const current = periodSlice(rows, period, custom);
  if (!current.length) return [];
  const end = period === 'custom' ? Math.max(0, Number(custom.start) - 1) : rows.length - current.length;
  return rows.slice(Math.max(0, end - current.length), end);
};
export const sumBy = (rows, key) => rows.reduce((a, r) => a + (Number(r[key]) || 0), 0);
export const averageBy = (rows, key) => rows.length ? sumBy(rows, key) / rows.length : 0;

// Brand-shaped vectors sourced from Simple Icons (simple-icons/simple-icons); bundled locally.
const BRAND_PATHS=Object.freeze({"facebook":"M9.101 23.691v-7.98H6.627v-3.667h2.474v-1.58c0-4.085 1.848-5.978 5.858-5.978.401 0 .955.042 1.468.103a8.68 8.68 0 0 1 1.141.195v3.325a8.623 8.623 0 0 0-.653-.036 26.805 26.805 0 0 0-.733-.009c-.707 0-1.259.096-1.675.309a1.686 1.686 0 0 0-.679.622c-.258.42-.374.995-.374 1.752v1.297h3.919l-.386 2.103-.287 1.564h-3.246v8.245C19.396 23.238 24 18.179 24 12.044c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.628 3.874 10.35 9.101 11.647Z","instagram":"M7.0301.084c-1.2768.0602-2.1487.264-2.911.5634-.7888.3075-1.4575.72-2.1228 1.3877-.6652.6677-1.075 1.3368-1.3802 2.127-.2954.7638-.4956 1.6365-.552 2.914-.0564 1.2775-.0689 1.6882-.0626 4.947.0062 3.2586.0206 3.6671.0825 4.9473.061 1.2765.264 2.1482.5635 2.9107.308.7889.72 1.4573 1.388 2.1228.6679.6655 1.3365 1.0743 2.1285 1.38.7632.295 1.6361.4961 2.9134.552 1.2773.056 1.6884.069 4.9462.0627 3.2578-.0062 3.668-.0207 4.9478-.0814 1.28-.0607 2.147-.2652 2.9098-.5633.7889-.3086 1.4578-.72 2.1228-1.3881.665-.6682 1.0745-1.3378 1.3795-2.1284.2957-.7632.4966-1.636.552-2.9124.056-1.2809.0692-1.6898.063-4.948-.0063-3.2583-.021-3.6668-.0817-4.9465-.0607-1.2797-.264-2.1487-.5633-2.9117-.3084-.7889-.72-1.4568-1.3876-2.1228C21.2982 1.33 20.628.9208 19.8378.6165 19.074.321 18.2017.1197 16.9244.0645 15.6471.0093 15.236-.005 11.977.0014 8.718.0076 8.31.0215 7.0301.0839m.1402 21.6932c-1.17-.0509-1.8053-.2453-2.2287-.408-.5606-.216-.96-.4771-1.3819-.895-.422-.4178-.6811-.8186-.9-1.378-.1644-.4234-.3624-1.058-.4171-2.228-.0595-1.2645-.072-1.6442-.079-4.848-.007-3.2037.0053-3.583.0607-4.848.05-1.169.2456-1.805.408-2.2282.216-.5613.4762-.96.895-1.3816.4188-.4217.8184-.6814 1.3783-.9003.423-.1651 1.0575-.3614 2.227-.4171 1.2655-.06 1.6447-.072 4.848-.079 3.2033-.007 3.5835.005 4.8495.0608 1.169.0508 1.8053.2445 2.228.408.5608.216.96.4754 1.3816.895.4217.4194.6816.8176.9005 1.3787.1653.4217.3617 1.056.4169 2.2263.0602 1.2655.0739 1.645.0796 4.848.0058 3.203-.0055 3.5834-.061 4.848-.051 1.17-.245 1.8055-.408 2.2294-.216.5604-.4763.96-.8954 1.3814-.419.4215-.8181.6811-1.3783.9-.4224.1649-1.0577.3617-2.2262.4174-1.2656.0595-1.6448.072-4.8493.079-3.2045.007-3.5825-.006-4.848-.0608M16.953 5.5864A1.44 1.44 0 1 0 18.39 4.144a1.44 1.44 0 0 0-1.437 1.4424M5.8385 12.012c.0067 3.4032 2.7706 6.1557 6.173 6.1493 3.4026-.0065 6.157-2.7701 6.1506-6.1733-.0065-3.4032-2.771-6.1565-6.174-6.1498-3.403.0067-6.156 2.771-6.1496 6.1738M8 12.0077a4 4 0 1 1 4.008 3.9921A3.9996 3.9996 0 0 1 8 12.0077","youtube":"M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z","tiktok":"M12.525.02c1.31-.02 2.61-.01 3.91-.02.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.15-.23-3.02.37-.63.41-1.11 1.04-1.36 1.75-.21.51-.15 1.07-.14 1.61.24 1.64 1.82 3.02 3.5 2.87 1.12-.01 2.19-.66 2.77-1.61.19-.33.4-.67.41-1.06.1-1.79.06-3.57.07-5.36.01-4.03-.01-8.05.02-12.07z"});
export const cloudflareLogo=(label='Cloudflare')=>'<span class="platform-logo platform-logo--cloudflare" role="img" aria-label="'+esc(label)+'"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="#F38020" d="M16.51 17.5H6.12c-1.8 0-3.27-1.45-3.27-3.24 0-1.57 1.13-2.9 2.66-3.19.16-2.55 2.28-4.57 4.89-4.57 2.13 0 3.96 1.35 4.62 3.32.45-.19.95-.29 1.49-.29 2.04 0 3.69 1.65 3.69 3.68 0 2.02-1.65 3.66-3.69 3.66Zm.74-3.71-.13-.42c-.16-.54-.52-.87-1.06-.87-.4 0-.77.14-1.05.4-.15-1.45-1.38-2.58-2.88-2.58-1.6 0-2.9 1.3-2.9 2.9 0 .14.01.28.03.41H6.12c-.78 0-1.41.63-1.41 1.4 0 .77.63 1.4 1.41 1.4h11.13c.96 0 1.74-.77 1.74-1.72 0-.79-.55-1.47-1.74-.92Z"/></svg></span>';

export const platformLogo=(key,label=key)=>{
 if(key==='cloudflare')return cloudflareLogo(label);
 const d=BRAND_PATHS[key];
 if(!d)return '<span class="platform-logo" aria-label="'+esc(label)+'">'+esc(String(label).slice(0,2).toUpperCase())+'</span>';
 const fill=key==='facebook'?'#0866FF':key==='youtube'?'#FF0033':'#FFFFFF';
 const paths=key==='tiktok'?'<path d="'+d+'" fill="#25F4EE" transform="translate(-.65,-.35)"/><path d="'+d+'" fill="#FE2C55" transform="translate(.65,.35)"/><path d="'+d+'" fill="#FFFFFF"/>':'<path d="'+d+'" fill="'+fill+'"/>';
 return '<span class="platform-logo platform-logo--'+esc(key)+'" role="img" aria-label="'+esc(label)+'"><svg viewBox="-1 -1 26 26" aria-hidden="true" focusable="false">'+paths+'</svg></span>';
};

export function interactiveLineChart({ id, title, rows, series, hidden = new Set(), unit = '' }) {
  const visible = series.filter((s) => !hidden.has(s.key));
  const W = 720, H = 280, pad = 42, base = H - 38, top = 22;
  const values = visible.flatMap((s) => rows.map((r) => Number(r[s.key]))).filter(Number.isFinite);
  const max = values.length ? Math.max(...values) : 1, min = values.length ? Math.min(...values) : 0;
  const x = (i) => pad + (i / Math.max(1, rows.length - 1)) * (W - pad * 2);
  const y = (v) => base - ((v - min) / Math.max(1, max - min)) * (base - top);
  const grid = [0, .25, .5, .75, 1].map((f) => `<line class="chart-grid" x1="${pad}" x2="${W - pad}" y1="${(base - f * (base - top)).toFixed(1)}" y2="${(base - f * (base - top)).toFixed(1)}"/><text class="axis" x="4" y="${(base - f * (base - top) + 4).toFixed(1)}">${num(Math.round(min + f * (max - min)))}</text>`).join('');
  const lines = visible.map((s) => {
    const si = series.indexOf(s);
    const pts = rows.map((r, i) => `${x(i).toFixed(1)},${y(Number(r[s.key]) || 0).toFixed(1)}`).join(' ');
    const dots = rows.map((r, i) => {
      const prev = rows[i - 1]?.[s.key];
      const dayTotal = visible.reduce((a, vs) => a + (Number(r[vs.key]) || 0), 0);
      return `<circle class="chart-dot chart-dot--${si} chart-point" ${pointAttrs({ series: s.label, label: `Día ${r.day}`, metric: unit ? unit.charAt(0).toUpperCase() + unit.slice(1) : 'Valor', value: Number(r[s.key]) || 0, share: pct(Number(r[s.key]) || 0, dayTotal), delta: formatDelta(Number(r[s.key]), Number(prev)), diff: diffText(Number(r[s.key]), Number(prev)), unit, period: 'Periodo seleccionado · DEMO' })} cx="${x(i).toFixed(1)}" cy="${y(Number(r[s.key]) || 0).toFixed(1)}" r="4.5"/>`;
    }).join('');
    return `<polyline class="chart-line chart-line--${si}" points="${pts}"/>${dots}`;
  }).join('');
  const labels = rows.map((r, i) => i % Math.ceil(rows.length / 6 || 1) === 0 ? `<text class="axis" x="${(x(i) - 10).toFixed(1)}" y="${H - 10}">D${esc(r.day)}</text>` : '').join('');
  const legend = series.map((s, i) => `<button type="button" class="legend-toggle ${hidden.has(s.key) ? 'is-off' : ''}" data-action="chart-toggle:${esc(s.key)}" aria-pressed="${hidden.has(s.key) ? 'false' : 'true'}"><i class="sw sw--${i}"></i>${esc(s.label)}</button>`).join('');
  const summary = visible.length ? visible.map((s) => `${s.label}: ${unit === '%' ? averageBy(rows, s.key).toFixed(1).replace('.', ',') + ' %' : num(sumBy(rows, s.key))}`).join(' · ') : 'Sin series visibles.';
  const allVals = visible.flatMap((s) => rows.map((r) => Number(r[s.key]))).filter(Number.isFinite);
  const statsLine = allVals.length ? `Máximo ${num(Math.max(...allVals))} · Mínimo ${num(Math.min(...allVals))} · Promedio ${num(Math.round(allVals.reduce((a, b) => a + b, 0) / allVals.length))}` : '';
  return chartShell(id, `<div class="legend legend--buttons">${legend}</div><svg class="chart chart--interactive" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}. ${esc(summary)}">${grid}${lines}${labels}</svg>`, `${summary}${statsLine ? ' · ' + statsLine : ''}`);
}

export const proposalMoveAllowed = (from, to) => {
  const proposalStages = new Set(['prepared', 'awaiting_transfer', 'action_required', 'blocked']);
  const remoteStages = new Set(['transferred', 'remote_scheduled', 'publication_pending', 'published_confirmed']);
  if (remoteStages.has(to)) return { ok: false, reason: 'Los estados remotos requieren evidencia oficial del backend.' };
  if (!proposalStages.has(from) || !proposalStages.has(to)) return { ok: false, reason: 'Movimiento no permitido en el tablero de propuestas.' };
  return { ok: true, reason: 'Propuesta DEMO actualizada sin cambiar el estado oficial.' };
};
