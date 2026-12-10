import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { button } from '../src/components.js';
import { renderConnectionCard } from '../src/connections-panel.js';
import { renderLocalAgentsSection } from '../src/local-agents-panel.js';
import { setLanguage } from '../src/i18n/index.js';

const css = await readFile(new URL('../styles.css', import.meta.url), 'utf8');
const app = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');
const panel = await readFile(new URL('../src/connections-panel.js', import.meta.url), 'utf8');
const components = await readFile(new URL('../src/components.js', import.meta.url), 'utf8');
// Extrae solo la sección CSS entre un marcador y el siguiente (las secciones se añaden al final del archivo).
const section = (marker, nextMarker) => {
  const after = css.split(marker)[1] ?? '';
  return nextMarker ? after.split(nextMarker)[0] : after;
};

// Final UX — Fase 1: separación entre tarjetas 20-28 px y padding interno 18-24 px.
test('Final UX Fase 1: espaciado global entre tarjetas y padding interno', () => {
  const s = section('/* Final UX — Fase 1', '/* Final UX — Fase 2');
  assert.ok(s, 'falta la sección Final UX — Fase 1 en styles.css');
  for (const rule of ['.grid{gap:22px}', '.kpis{gap:20px}', '.dash-grid{gap:22px}', '.platform-grid{gap:22px}', '.card__body{padding:clamp(18px,2.4vw,24px)}', '.card__head{padding:18px 22px}']) {
    assert.ok(s.includes(rule), 'falta regla Final UX Fase 1: ' + rule);
  }
});

// Final UX — Fase 1: botones de mínimo 44 px de altura.
test('Final UX Fase 1: botones con altura mínima de 44 px', () => {
  assert.match(css, /\.btn,.file-pick,.wizard-step,.segmented button,.theme-switch button\{min-height:44px/);
  const s = section('/* Final UX — Fase 1', '/* Final UX — Fase 2');
  for (const rule of ['.icon-btn{width:44px;height:44px}', '.legend-toggle{min-height:44px', '.mini-actions button{min-height:44px', '.carousel-thumbs button{min-height:44px}']) {
    assert.ok(s.includes(rule), 'falta regla de altura 44px: ' + rule);
  }
});

// Final UX — Fase 1: transiciones suaves de 150-250 ms (sin transiciones de 350 ms en tarjetas).
test('Final UX Fase 1: transiciones de tarjetas dentro de 150-250 ms', () => {
  const s = section('/* Final UX — Fase 1', '/* Final UX — Fase 2');
  assert.ok(s.includes('.platform-card{transition:transform .2s var(--ease),box-shadow .2s var(--ease)}'));
  assert.doesNotMatch(s, /transition:[^;]*\.35s/);
});

// Final UX — Fase 1: botones con icono opcional y texto descriptivo.
test('Final UX Fase 1: el helper button admite iconos y los usa en acciones principales', () => {
  assert.match(components, /const BTN_ICONS = \{/);
  assert.match(components, /icon = ''/);
  const html = button('Preparar contenido', { variante: 'primary', icon: 'upload' });
  assert.match(html, /<svg viewBox="0 0 24 24" aria-hidden="true">/);
  assert.match(html, /Preparar contenido/);
  assert.match(app, /icon:\s*["']upload["']/);
  assert.match(app, /icon:\s*["']calendar["']/);
  assert.match(app, /icon:'left'/);
  assert.match(app, /icon:'right'/);
});

// Final UX — Fase 2: como máximo dos videos por fila en escritorio, uno cuando el espacio no alcanza.
test('Final UX Fase 2: rejillas de video con máximo dos columnas en escritorio', () => {
  const s = section('/* Final UX — Fase 2', '/* Final UX — Fase 3');
  assert.ok(s, 'falta la sección Final UX — Fase 2 en styles.css');
  assert.ok(s.includes('.video-review-grid,.cover-review-grid,.subtitle-review-grid,.publication-grid,.organized-grid{grid-template-columns:repeat(2,minmax(0,1fr))}'), 'las rejillas de video deben tener 2 columnas en escritorio');
  assert.ok(s.includes('@media(max-width:760px){.video-review-grid,.cover-review-grid,.subtitle-review-grid,.publication-grid,.organized-grid{grid-template-columns:minmax(0,1fr)}'), 'las rejillas de video deben bajar a 1 columna con poco espacio');
});

// Final UX — Fase 2: el reproductor conserva la proporción original sin recorte ni franjas artificiales.
test('Final UX Fase 2: el reproductor se ajusta a la proporción real del video', () => {
  const s = section('/* Final UX — Fase 2', '/* Final UX — Fase 3');
  assert.ok(s.includes('.inline-video-player{width:auto;max-width:100%;height:auto;max-height:min(44vh,360px)'), 'el reproductor debe dimensionarse por su proporción real con altura máxima');
  assert.doesNotMatch(s, /aspect-ratio:9\/16/);
});

// Final UX — Fase 3: selector de portadas en modal, una por fila, sin cuadrícula pequeña dentro de la tarjeta.
test('Final UX Fase 3: selector de portadas en diálogo modal con una portada por fila', () => {
  assert.doesNotMatch(app, /class="cover-picker"/);
  assert.doesNotMatch(app, /class="cover-options"/);
  assert.doesNotMatch(app, /bindCoverPickers\(\)/);
  assert.match(app, /<dialog class="cover-dialog" id="coverDialog"/);
  assert.match(app, /cover-open:/);
  assert.match(app, /coverConfirm/);
  assert.match(app, /coverCancel/);
  assert.match(app, /class="cover-row/);
  assert.match(app, /data-cover-dimensions/);
  assert.match(app, /function openCoverDialog\(/);
  const s = section('/* Final UX — Fase 3');
  assert.ok(s, 'falta la sección Final UX — Fase 3 en styles.css');
  assert.ok(s.includes('.cover-dialog{'), 'falta el estilo del diálogo de portadas');
  assert.ok(s.includes('.cover-row{display:grid;grid-template-columns:120px minmax(0,1fr) auto;'), 'cada portada debe ocupar una fila con miniatura grande');
});

// Final UX — Fase 4: panel de conexiones, una red por fila en orden Facebook, Instagram, YouTube, TikTok.
test('Final UX Fase 4: redes sociales en una fila por red, en orden, sin rejilla de cuatro', () => {
  assert.match(app, /conn-social-stack/);
  assert.doesNotMatch(app, /\$\{localAccountForm\(key\)\}/);
  assert.match(app, /renderConnectionCard\(/);
  assert.match(app, /class="connection-list"/);
  const platformsBlock = app.match(/const platforms = \[[\s\S]*?\];/);
  assert.ok(platformsBlock, 'falta el arreglo de plataformas en V.redes');
  const order = ["'facebook'", "'instagram'", "'youtube'", "'tiktok'"];
  const idx = order.map((k) => platformsBlock[0].indexOf(k));
  assert.ok(idx.every((i) => i >= 0), 'faltan redes en el panel de conexiones');
  assert.ok(idx[0] < idx[1] && idx[1] < idx[2] && idx[2] < idx[3], 'el orden debe ser Facebook, Instagram, YouTube, TikTok');
  setLanguage('es');
  const sampleConnHtml = renderConnectionCard({
    snapshot: { provider: 'youtube', label: 'YouTube', state: 'CONNECTED', power: 'ON', accountName: 'Canal', accountId: 'UC123', permissionsGranted: ['youtube.upload'], capabilities: { read: 'available', publish: 'available' }, stats: { followers: 10 }, led: { color: 'green', label: 'ON' } },
    formats: 'Shorts / Video',
    officialMode: true
  });
  for (const field of ['ID de cuenta', 'Vencimiento del token', 'Tiempo restante', 'Permisos', 'Fecha de conexión', 'Próxima verificación automática', 'Estadísticas', 'Último error']) {
    assert.match(sampleConnHtml, new RegExp(field.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), 'falta el campo de conexión: ' + field);
  }
  assert.match(panel, /conn-led/);
  assert.match(sampleConnHtml, /Verificar ahora/);
  assert.match(sampleConnHtml, /Reconectar/);
  assert.match(sampleConnHtml, /Cambiar token/);
  assert.match(sampleConnHtml, /Desconectar/);
});

// Final UX — Fase 4: el formulario de conexión vive en un diálogo modal, no dentro de la tarjeta.
test('Final UX Fase 4: formulario de cuenta en diálogo modal con cierre al verificar', () => {
  assert.match(app, /<dialog class="account-dialog" id="accountDialog"/);
  assert.match(app, /querySelector\('#accountDialog'\)/);
  assert.match(app, /showConnToast/);
  assert.match(app, /accountCheckOpen=null/);
  const s = section('/* Final UX — Fase 4');
  assert.ok(s, 'falta la sección Final UX — Fase 4 en styles.css');
  assert.ok(s.includes('.connection-list{display:grid;gap:24px}'), 'la lista de conexiones debe tener 24 px entre tarjetas');
  assert.ok(s.includes('.connection-row{padding:24px'), 'cada fila debe tener 24 px de padding interno');
  assert.ok(s.includes('.conn-details{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))'), 'los detalles deben ir en dos columnas');
  assert.ok(s.includes('.local-account-form input,.local-account-form select,.ai-connection-dialog input,.ai-connection-dialog select{min-height:52px}'), 'los campos de conexión deben medir mínimo 52 px');
  assert.ok(s.includes('.conn-led.is-on{'), 'falta el LED de conexión activa');
  assert.ok(s.includes('@media(max-width:760px){.conn-details{grid-template-columns:minmax(0,1fr)}'), 'en móvil los detalles deben apilarse en una columna');
});

// Final UX — Fase 4: proveedores de IA en la misma distribución, sin simular conexiones.
test('Final UX Fase 4: proveedores de IA en una fila por proveedor, en orden GPT, Claude, Gemini, Muse AI', () => {
  assert.doesNotMatch(app, /ai-provider-grid/);
  const order = ["'gpt','claude','gemini','muse'"];
  assert.ok(app.includes(order[0]), 'el panel de IA debe ordenar GPT, Claude, Gemini, Muse AI');
  assert.match(app, /ai-connection-row-disconnect:/);
  assert.match(app, /renderLedIndicator\(snap\)/);
  setLanguage('es');
  const agentsSampleHtml = renderLocalAgentsSection({ localAgentsState: { agents: { gpt: { installed: true, authenticated: true, status: 'ON', selectedModel: 'gpt-5', quota: { source: 'unverified' } } } }, selectedProvider: 'gpt', officialMode: true });
  assert.match(agentsSampleHtml, /Modelo seleccionado/);
  assert.match(agentsSampleHtml, /Cuota/);
  assert.match(app, /function aiConnectionAction\(action,providerOverride\)/);
});

test('previews cap actual player height rather than only generic CSS selector',()=>{assert.match(css,/\.inline-video-frame>\.inline-video-player,\.inline-video-frame\.is-landscape>\.inline-video-player/);assert.match(css,/--mr-preview-height:min\(44vh,360px\)/);assert.match(css,/grid-template-columns:repeat\(2,minmax\(0,440px\)\)/);});
