import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { percentChange, formatDelta, periodSlice, interactiveLineChart, proposalMoveAllowed, platformLogo } from '../web/src/components.js';
import { STATS, PATTERN_LAB } from '../web/src/data.js';

test('Premium V4 percentages use N/D when previous period is zero or missing', () => {
  assert.equal(percentChange(150, 100), 50);
  assert.equal(percentChange(10, 0), null);
  assert.equal(formatDelta(10, 0), 'N/D');
  assert.match(formatDelta(90, 100), /-10,0 %/);
});

test('Premium V4 period filters slice the synthetic daily series', () => {
  assert.equal(STATS.daily.length, 90);
  assert.equal(periodSlice(STATS.daily, 'today').length, 1);
  assert.equal(periodSlice(STATS.daily, '7').length, 7);
  assert.equal(periodSlice(STATS.daily, '30').length, 30);
  assert.equal(periodSlice(STATS.daily, 'custom', { start: 61, end: 90 }).length, 30);
  assert.deepEqual(periodSlice(STATS.daily, 'custom', { start: 90, end: 61 }), []);
});

test('Premium V4 interactive chart exposes focusable points, tooltip and legend toggles', () => {
  const html = interactiveLineChart({ id: 'test', title: 'Prueba DEMO', rows: STATS.daily.slice(-7), series: [{ key: 'facebook', label: 'Facebook' }], hidden: new Set(), unit: 'reproducciones' });
  assert.match(html, /chart-tooltip/);
  assert.match(html, /data-chart-point="1"/);
  assert.match(html, /tabindex="0"/);
  assert.match(html, /data-action="chart-toggle:facebook"/);
  assert.match(html, /Facebook:/);
});

test('Premium V4 Kanban proposal moves reject remote states', () => {
  assert.equal(proposalMoveAllowed('prepared', 'awaiting_transfer').ok, true);
  assert.equal(proposalMoveAllowed('prepared', 'remote_scheduled').ok, false);
  assert.equal(proposalMoveAllowed('prepared', 'published_confirmed').ok, false);
  assert.match(proposalMoveAllowed('prepared', 'transferred').reason, /evidencia oficial/);
});

test('Premium V4 platform logos and app markers are present without real connections', async () => {
  for (const key of ['facebook', 'instagram', 'tiktok', 'youtube']) assert.match(platformLogo(key), new RegExp(`platform-logo--${key}`));
  const html = await readFile(new URL('../web/index.html', import.meta.url), 'utf8');
  assert.match(html, /id="channelButton"/);
  assert.match(html, /role="listbox"/);
  const app = await readFile(new URL('../web/src/app.js', import.meta.url), 'utf8');
  for (const marker of ['cal-view:', 'media-lightbox', 'officialStatsMetric', 'aiConnectionPanel', 'renderBackgroundBatchPanel']) assert.match(app, new RegExp(marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  // Only the explicit, typed display preferences are allowed in addition to theme.
  const withoutDisplayPrefs = app.replace("localStorage.setItem('mr-autopost-local-preferences-v1', JSON.stringify(next))", '');
  assert.doesNotMatch(withoutDisplayPrefs, /localStorage\.setItem\('(?!theme')/);
});

import { barChart, lineChart, platformRows, donutChart } from '../web/src/components.js';

test('Premium V4.1 charts expose floating tooltip data with share and variation', () => {
  const bars = barChart(STATS.series, STATS.semanas, { id: 'weekly', keys: [{ key: 'facebook' }, { key: 'instagram' }, { key: 'tiktok' }, { key: 'youtube' }] });
  assert.match(bars, /chart-float/);
  assert.match(bars, /data-share="/);
  assert.match(bars, /data-metric="Reproducciones"/);
  assert.match(bars, /chart-toggle:facebook/);
  const line = lineChart(STATS.tendencia, STATS.semanas);
  assert.match(line, /Máximo/);
  assert.match(line, /data-diff="/);
  const rows = platformRows(STATS.daily.slice(-30), STATS.daily.slice(-60, -30), [{ key: 'facebook', label: 'Facebook' }, { key: 'instagram', label: 'Instagram' }]);
  assert.match(rows, /Participación/);
  assert.match(rows, /platform-fill--anim/);
  assert.match(donutChart(STATS.tipos), /data-share="/);
});

test('Premium V4.1 weekly series derives from the daily synthetic source', () => {
  const lastWeekFb = STATS.daily.slice(-7).reduce((a, r) => a + r.facebook, 0);
  assert.equal(STATS.series.Facebook[5], lastWeekFb);
  assert.equal(STATS.tendencia[5], ['facebook', 'instagram', 'tiktok', 'youtube'].reduce((a, k) => a + STATS.daily.slice(-7).reduce((x, r) => x + r[k], 0), 0));
});

test('Premium V4.1 pattern lab separates hypotheses from proven results', async () => {
  assert.equal(PATTERN_LAB.publication.vistas, 1000000);
  assert.equal(PATTERN_LAB.patterns.length, 6);
  for (const p of PATTERN_LAB.patterns) {
    for (const field of ['evidencia', 'muestra', 'confianza', 'metrica', 'hipotesis', 'recomendacion', 'resultado']) assert.ok(p[field], `${p.id}.${field}`);
    assert.ok(p.publicaciones.length >= 3);
    assert.equal(p.resultado, 'N/D');
  }
  for (const x of PATTERN_LAB.experiments) {
    for (const field of ['original', 'propuesta', 'metrica', 'periodo', 'resultado', 'decision']) assert.ok(x[field], field);
  }
  const app = await readFile(new URL('../web/src/app.js', import.meta.url), 'utf8');
  assert.match(app, /pattern-select/);
});

test('Premium V4.1 screen review keeps KPI, transfer progress and pause states legible', async () => {
  const app = await readFile(new URL('../web/src/app.js', import.meta.url), 'utf8');
  const css = await readFile(new URL('../web/styles.css', import.meta.url), 'utf8');
  assert.match(app, /pause-list/);
  assert.match(app, /renderBackgroundBatchPanel/);
  assert.match(css, /\.kpi\{justify-content:center;min-height:118px\}/);
  assert.match(css, /\.table--transfers\{min-width:920px\}/);
  assert.match(css, /\.pause-row\{/);
});

test('Premium V4.1 themes adapt contrast, charts and 3D lighting per mode', async () => {
  const css = await readFile(new URL('../web/styles.css', import.meta.url), 'utf8');
  const app = await readFile(new URL('../web/src/app.js', import.meta.url), 'utf8');
  assert.match(css, /:root\[data-theme=light\]\{color-scheme:light\}/);
  assert.match(css, /\.platform-hero \.badge\{background:rgba\(7,11,24,\.34\);color:#fff/);
  assert.match(css, /:root\[data-theme=light\] \.ai-core--brain\{/);
  assert.match(css, /\.legend--buttons \.sw--0\{background:#1877f2\}/);
  assert.match(css, /\.platform-fill--3\{fill:#ff0033\}/);
  assert.match(app, /matchMedia\('\(prefers-color-scheme: light\)'\)/);
  assert.match(app, /mode === 'auto'/);
});

test('Premium V4.1 performance and accessibility keep first screen light and keyboard-safe', async () => {
  const app = await readFile(new URL('../web/src/app.js', import.meta.url), 'utf8');
  const components = await readFile(new URL('../web/src/components.js', import.meta.url), 'utf8');
  const css = await readFile(new URL('../web/styles.css', import.meta.url), 'utf8');
  assert.doesNotMatch(app, /from '\.\/brain3d\.js'/);
  assert.match(app, /import\('\.\/brain3d\.js'\)/);
  assert.match(app, /focusout/);
  assert.match(components, /aria-label="\$\{esc\(series\)\}/);
  assert.match(css, /prefers-reduced-motion:reduce/);
  assert.match(css, /:focus-visible\{outline:3px solid var\(--cyan\)/);
});

test('Premium V4.2 tooltips avoid native duplicates, clipping and invented zero minima', async () => {
  const components = await readFile(new URL('../web/src/components.js', import.meta.url), 'utf8');
  const app = await readFile(new URL('../web/src/app.js', import.meta.url), 'utf8');
  const css = await readFile(new URL('../web/styles.css', import.meta.url), 'utf8');
  assert.doesNotMatch(components, /<title>/);
  assert.doesNotMatch(components, /title="\$\{esc\(cols\[ci\]\)\}/);
  assert.match(components, /chart-tooltip sr/);
  assert.match(components, /observed = values\.filter\(Number\.isFinite\)/);
  assert.match(components, /const values = visible\.flatMap/);
  assert.match(app, /innerWidth - margin - w \/ 2/);
  assert.match(app, /document\.body\.appendChild\(fl\)/);
  assert.match(css, /\.chart-float\{position:fixed/);
  const html = lineChart([120, 180, 150], ['S1', 'S2', 'S3']);
  assert.match(html, /Mínimo 120/);
  assert.doesNotMatch(html, /Mínimo 0/);
});

test('Premium V4.2 brain links are measured from real nodes and finish completed', async () => {
  const app = await readFile(new URL('../web/src/app.js', import.meta.url), 'utf8');
  const css = await readFile(new URL('../web/styles.css', import.meta.url), 'utf8');
  assert.match(app, /function layoutAiLinks\(\)/);
  assert.match(app, /data-ai-link=/);
  assert.match(app, /data-ai-endpoint-start=/);
  assert.match(app, /ai-logo--/);
  assert.match(css, /\.ai-logo--gemini/);
  assert.match(css, /\.ai-link\.is-done/);
});

test('Premium V4.2 AI roles are editorial, configurable and evidence-based', async () => {
  const data = await readFile(new URL('../web/src/data.js', import.meta.url), 'utf8');
  const app = await readFile(new URL('../web/src/app.js', import.meta.url), 'utf8');
  assert.match(data, /Análisis inicial y métricas/);
  assert.match(data, /Estrategia editorial y SEO/);
  assert.match(data, /Calidad narrativa/);
  assert.match(data, /Evaluación visual/);
  assert.match(data, /Inicial configurable/);
  assert.doesNotMatch(data, /Interfaz y Meta|Auditoría independiente|Coordinación e integración/);
  assert.match(app, /AI_PROVIDER_ORDER/);
});

test('Premium V4.2 social optimization creates distinct proposals per platform', async () => {
  const data = await readFile(new URL('../web/src/data.js', import.meta.url), 'utf8');
  const app = await readFile(new URL('../web/src/app.js', import.meta.url), 'utf8');
  assert.match(data, /SOCIAL_OPTIMIZATION/);
  assert.match(data, /Análisis inicial de Gemini|analisisGemini/);
  assert.match(data, /Etiquetas SEO|etiquetas:/);
  assert.match(data, /The call that was never recorded/);
  assert.match(app, /syncBatchCopiesToSchedule/);
});

test('Premium V4.2 pattern lab records validation state and comparison dimensions', async () => {
  const data = await readFile(new URL('../web/src/data.js', import.meta.url), 'utf8');
  assert.match(data, /comparisonDimensions/);
  assert.match(data, /Hipótesis sin validar/);
  assert.match(data, /anterior: 'N\/D'/);
});

test('Premium V4.2 content improvements are actionable without editing originals', async () => {
  const data = await readFile(new URL('../web/src/data.js', import.meta.url), 'utf8');
  const app = await readFile(new URL('../web/src/app.js', import.meta.url), 'utf8');
  assert.match(data, /CONTENT_IMPROVEMENTS/);
  assert.match(data, /Retención a 3 s/);
  assert.match(data, /no inventar segundos/);
  assert.match(app, /improvement-state/);
});

test('Premium V4.2 multimodal analysis distinguishes available data and Zero Storage limits', async () => {
  const data = await readFile(new URL('../web/src/data.js', import.meta.url), 'utf8');
  assert.match(data, /MULTIMODAL_SOURCES/);
  assert.match(data, /No inventar observaciones visuales/);
  assert.match(data, /No enviado/);
});

test('Premium V4.2 editorial memory keeps channel learning evidence-based', async () => {
  const data = await readFile(new URL('../web/src/data.js', import.meta.url), 'utf8');
  assert.match(data, /EDITORIAL_MEMORY/);
  assert.match(data, /Recuperar métricas/);
  assert.match(data, /Rendimiento|rendimientoAgentes/);
});

test('Premium V4.2 phase 24 calendar uses America/Lima date keys independent of browser timezone', async () => {
  const app = await readFile(new URL('../web/src/app.js', import.meta.url), 'utf8');
  assert.match(app, /timezone:\s*'America\/Lima'/);
  assert.match(app, /Date\.UTC\(year, month, 1\)/);
  assert.match(app, /const dateKey =/);
  assert.doesNotMatch(app, /new Date\(year, month, d\)/);
});

test('Premium V4.2 phase 24 keeps stable platform colors when series are hidden', () => {
  const html = interactiveLineChart({ id: 'colors', title: 'Colores DEMO', rows: STATS.daily.slice(-7), series: [{ key: 'facebook', label: 'Facebook' }, { key: 'instagram', label: 'Instagram' }, { key: 'tiktok', label: 'TikTok' }], hidden: new Set(['facebook']), unit: 'reproducciones' });
  assert.match(html, /chart-line--1/);
  assert.match(html, /chart-line--2/);
  assert.doesNotMatch(html, /chart-line--0/);
  assert.match(html, /chart-dot--1/);
});

test('Premium V4.2 phase 24 averages retention percentages instead of summing them', () => {
  const rows = [{ day: 1, retencion: 60 }, { day: 2, retencion: 80 }];
  const html = interactiveLineChart({ id: 'retention', title: 'Retención DEMO', rows, series: [{ key: 'retencion', label: 'Retención media' }], hidden: new Set(), unit: '%' });
  assert.match(html, /Retención media: 70,0 %/);
  assert.doesNotMatch(html, /Retención media: 140/);
});
