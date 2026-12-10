import { selectedBrandAccounts } from './selected-brand-accounts.js';
// Real Brands & Channels UI Module — MR AUTOPOST CLOUD
// Displays real auto-detected accounts, official profile photos, real stats/growth (N/D when unavailable),
// explicit connection sharing without credential duplication, and strict per-brand isolation.

import { esc, badge, button, kpi, empty, platformLogo } from './components.js';
import { renderLedIndicator, renderToast, formatLocalDate } from './connections-panel.js';
import { t, formatNumber } from './i18n/index.js';

const capLabel = (key) => ({
  available: t('common.available'),
  unavailable: t('common.unavailable'),
  unknown: t('common.unverified'),
  blocked_policy: t('common.readOnlyBlocked'),
  pending_approval: t('common.pendingApproval')
}[key] ?? t('common.unverified'));

const fmtNum = (n) => Number.isFinite(n) ? formatNumber(Number(n)) : t('common.nd');

function avatarMarkup(proxyUrl, name, sizeClass = 'brand-avatar', fallbackUrl = null) {
  const initial = esc(String(name || '?').trim().slice(0, 1).toUpperCase() || '?');
  const src = proxyUrl || fallbackUrl;
  const brandPhoto = !proxyUrl && Boolean(fallbackUrl);
  const label = brandPhoto ? t('channels.brandPhotoAlt') : t('channels.accountPhotoAlt', { name });
  const fallback = proxyUrl && fallbackUrl && proxyUrl !== fallbackUrl ? ` data-profile-fallback="${esc(fallbackUrl)}"` : '';
  if (src) return `<span class="${sizeClass} brand-avatar--photo" role="img" aria-label="${esc(label)}" title="${esc(label)}">${initial}<img data-profile-image${fallback} src="${esc(src)}" alt="" loading="lazy"></span>`;
  return `<span class="${sizeClass}" aria-hidden="true">${initial}</span>`;
}

function formatGrowth(growth) {
  if (!growth) return t('common.nd');
  const sign = growth.delta > 0 ? '+' : '';
  const pct = growth.percent !== null ? ` (${sign}${growth.percent}%)` : '';
  return `${sign}${formatNumber(growth.delta)}${pct}`;
}

function renderPlatformAccountCard({ brand, acc, allBrands, busy }) {
  const otherBrands = allBrands.filter((b) => b.id !== brand.id);
  const samePlatformCount = (brand.accounts ?? []).filter((a) => a.platform === acc.platform).length;
  const moveOptions = [
    ...otherBrands.map((b) => `<option value="move:${esc(b.id)}">${esc(t('channels.moveTo', { name: b.name }))}</option>`),
    ...otherBrands.map((b) => `<option value="share:${esc(b.id)}">${esc(t('channels.shareWith', { name: b.name }))}</option>`),
    `<option value="move:__new__">${esc(t('channels.splitNewBrand'))}</option>`
  ].join('');
  const selected = selectedBrandAccounts(brand).includes(acc);
  const destControls = `<div class="row brand-destination-status">` +
    badge(selected ? t('channels.activeDestination') : t('channels.alternateAccount'), selected ? 'ok' : 'warn') +
    (acc.sharedGrantRef ? badge(t('channels.sharedConnectionBadge'), 'info') : '') +
    (!selected && samePlatformCount > 1 ? button(t('channels.useAsDestination'), { accion: `brand-select-dest:${brand.id}:${acc.platform}:${acc.remoteId}`, variante: 'primary', disabled: busy }) : '') +
    (acc.sharedGrantRef ? button(t('channels.unlinkShared'), { accion: `brand-unlink-shared:${brand.id}:${acc.accountKey}`, disabled: busy }) : '') +
    `</div>`;
  const metrics = [
    [t('dashboard.followersKpi'), acc.followers],
    [t('channels.postsKpi'), acc.posts],
    [t('channels.viewsKpi'), acc.views]
  ].filter(([, value]) => Number.isFinite(value)).map(([label, value]) => `<div><small>${esc(label)}</small><strong>${esc(fmtNum(value))}</strong></div>`);
  if (Number.isFinite(acc.growth?.delta)) metrics.push(`<div><small>${esc(t('channels.realGrowth'))}</small><strong>${esc(formatGrowth(acc.growth))}</strong></div>`);

  return `<article class="brand-platform-card" data-brand-platform="${esc(acc.platform)}" data-conn-state="${esc(acc.state)}">` +
    `<div class="brand-platform-head">` +
      `<div class="brand-platform-id">` +
        `${avatarMarkup(acc.avatarProxyUrl, acc.name, 'brand-avatar brand-avatar--sm', selected ? brand.avatarProxyUrl : null)}` +
        `<div class="brand-account-identity">` +
          `<div class="brand-account-name">${platformLogo(acc.platform, acc.platform)}<strong title="${esc(acc.name)}">${esc(acc.name)}</strong></div>` +
          `<small title="${esc(acc.username || acc.remoteId)}">${esc(acc.username || acc.platform)}</small>` +
          `<small class="brand-account-remote-id" title="ID: ${esc(acc.remoteId)}">ID: ${esc(acc.remoteId)}</small>` +
        `</div>` +
      `</div>` +
      `${renderLedIndicator({ state: acc.state, led: acc.led })}` +
    `</div>` +
    (metrics.length ? `<div class="brand-stats-grid">${metrics.join('')}</div>` : '') +
    `${destControls}` +
    `<div class="conn-caps-grid">` +
      `<div class="conn-cap-item"><span>${esc(t('channels.readCap'))}</span><strong>${esc(capLabel(acc.capabilities?.read))}</strong></div>` +
      `<div class="conn-cap-item"><span>${esc(t('channels.publishCap'))}</span><strong>${esc(capLabel(acc.capabilities?.publish))}</strong></div>` +
      `<div class="conn-cap-item"><span>${esc(t('channels.lastSync'))}</span><strong>${esc(formatLocalDate(acc.lastSyncedAt))}</strong></div>` +
    `</div>` +
    `<details class="brand-account-manage"><summary>${esc(t('channels.groupOrMove'))}</summary>` +
      `<div class="row brand-move-row">` +
        `<select data-move-target="${esc(brand.id)}:${esc(acc.accountKey)}" aria-label="${esc(acc.name)}" ${busy ? 'disabled' : ''}>${moveOptions}</select>` +
        `${button(t('common.apply'), { accion: `brand-move:${brand.id}:${acc.accountKey}`, disabled: busy })}` +
      `</div>` +
    `</details>` +
  `</article>`;
}

export function renderRealChannelsView({
  brands = [],
  activeBrandId = null,
  officialMode = false,
  busy = false,
  editingBrandId = null,
  creatingNew = false,
  toast = null,
  jobsCountFor = () => 0
} = {}) {
  const createForm = creatingNew
    ? `<section class="card brand-form-card"><div class="card__body">` +
        `<h3>${esc(t('channels.createTitle'))}</h3>` +
        `<div class="row">` +
          `<label>${esc(t('channels.brandName'))} <input id="newBrandName" autocomplete="off" placeholder="${esc(t('channels.brandNamePlaceholder'))}"></label>` +
          `<label>${esc(t('channels.primaryIdentity'))} <select id="newBrandIdentity"><option value="youtube">YouTube</option><option value="facebook">Facebook</option><option value="instagram">Instagram</option><option value="tiktok">TikTok</option></select></label>` +
        `</div>` +
        `<div class="row">` +
          `${button(busy ? t('channels.creating') : t('channels.createSubmit'), { accion: 'brand-create-submit', variante: 'primary', disabled: busy })}` +
          `${button(t('common.cancel'), { accion: 'brand-create-cancel', disabled: busy })}` +
        `</div>` +
      `</div></section>`
    : '';

  const toolbar = `<div class="row brand-toolbar">` +
    `${button(t('channels.connectRealAccount'), { accion: 'go:redes', variante: 'primary' })}` +
    `${button(t('channels.createNewBrand'), { accion: 'brand-create-open', disabled: busy || !officialMode })}` +
    `${button(t('channels.syncBrands'), { accion: 'brand-reload', disabled: busy })}` +
  `</div>`;

  if (!brands.length) {
    return `${renderToast(toast)}${toolbar}${createForm}` +
      `<section class="card"><div class="card__body">` +
      `${empty(officialMode ? t('channels.emptyOfficial') : t('channels.emptySim'))}` +
      `<p class="row">${button(t('common.goToSocial'), { accion: 'go:redes', variante: 'primary' })}</p>` +
      `</div></section>`;
  }

  const cards = brands.map((brand) => {
    const isActive = brand.id === activeBrandId;
    const isEditing = editingBrandId === brand.id;
    const destinations = selectedBrandAccounts(brand);
    const alternatives = (brand.accounts ?? []).filter((a) => !destinations.includes(a));
    const editForm = isEditing
      ? `<div class="brand-edit-box">` +
          `<label>${esc(t('channels.visibleNameHint', { platform: brand.avatarPlatform }))} <input id="editBrandName" value="${esc(brand.customName ?? '')}" autocomplete="off" placeholder="${esc(brand.name)}"></label>` +
          `<label>${esc(t('channels.identitySource'))} <select id="editBrandIdentity">` +
            `${['youtube', 'facebook', 'instagram', 'tiktok'].map((p) => `<option value="${p}" ${brand.avatarPlatform === p ? 'selected' : ''}>${p}</option>`).join('')}` +
          `</select></label>` +
          `<label>${esc(t('channels.editorialLang'))} <select id="editBrandLang">` +
            `<option value="">${esc(t('channels.editorialLangAuto'))}</option>` +
            `<option value="es" ${brand.editorialLanguage === 'es' ? 'selected' : ''}>Español (es)</option>` +
            `<option value="en" ${brand.editorialLanguage === 'en' ? 'selected' : ''}>English (en)</option>` +
            `<option value="vi" ${brand.editorialLanguage === 'vi' ? 'selected' : ''}>Tiếng Việt (vi)</option>` +
          `</select></label>` +
          `<div class="row">` +
            `${button(t('common.saveChanges'), { accion: 'brand-edit-save:' + brand.id, variante: 'primary', disabled: busy })}` +
            `${button(t('common.cancel'), { accion: 'brand-edit-cancel', disabled: busy })}` +
          `</div>` +
        `</div>`
      : '';

    return `<section class="card brand-card ${isActive ? 'brand-card--active' : ''}" data-brand-id="${esc(brand.id)}">` +
      `<div class="card__body">` +
        `<div class="brand-header">` +
          `<div class="brand-identity">` +
            `${avatarMarkup(brand.avatarProxyUrl, brand.name, 'brand-avatar brand-avatar--lg')}` +
            `<div>` +
              `<h2 class="ctitle">${esc(brand.name)}</h2>` +
              `<p class="sub tight">${esc(t('channels.primaryIdentityLabel', { platform: brand.primaryPlatform || t('common.none'), connected: brand.totals.connectedPlatforms, total: brand.totals.totalPlatforms }))}</p>` +
              `<div class="row">${selectedBrandAccounts(brand).map((a) => platformLogo(a.platform, a.name)).join('') || `<span class="hint">${esc(t('channels.noLinkedNets'))}</span>`}</div>` +
            `</div>` +
          `</div>` +
          `${badge(isActive ? t('channels.activeBrand') : t('channels.availableBrand'), isActive ? 'ok' : 'neutral')}` +
        `</div>` +
        `<div class="kpis mini-kpis">` +
          `${Number.isFinite(brand.totals.followers) ? kpi(t('channels.realFollowers'), fmtNum(brand.totals.followers), t('channels.selectedDestinationsWithData')) : ''}` +
          `${Number.isFinite(brand.totals.posts) ? kpi(t('channels.postsKpi'), fmtNum(brand.totals.posts), t('channels.officialNetworksWithData')) : ''}` +
          `${Number.isFinite(brand.totals.views) ? kpi(t('channels.viewsKpi'), fmtNum(brand.totals.views), t('channels.officialNetworksWithData')) : ''}` +
          `${kpi(t('channels.localJobs'), jobsCountFor(brand.id), t('channels.inPreparation'))}` +
        `</div>` +
        `<div class="row brand-actions">` +
          `${button(isActive ? t('channels.selectedBrand') : t('channels.workWithBrand'), { accion: 'chan:' + brand.id, variante: isActive ? 'secondary' : 'primary', disabled: isActive })}` +
          `${button(busy ? t('channels.refreshing') : t('channels.refreshStats'), { accion: 'brand-refresh:' + brand.id, disabled: busy || !brand.accounts.length })}` +
          `${button(t('channels.connectAnotherNet'), { accion: 'brand-connect:' + brand.id })}` +
          `${button(t('channels.editIdentity'), { accion: 'brand-edit-open:' + brand.id, disabled: busy })}` +
          `${brand.accounts.length === 0 ? button(t('channels.deleteBrand'), { accion: 'brand-delete:' + brand.id, disabled: busy }) : ''}` +
        `</div>` +
        `${editForm}` +
        `<div class="brand-platforms-grid">` +
          `${destinations.length
            ? destinations.map((acc) => renderPlatformAccountCard({ brand, acc, allBrands: brands, busy })).join('')
            : empty(brand.accounts.length ? t('channels.selectDestPrompt') : t('channels.noBrandNetsPrompt'))}` +
        `</div>` +
        `${alternatives.length ? `<details class="brand-alternatives"><summary>${esc(t('channels.alternativesSummary', { count: alternatives.length }))}</summary><p class="hint">${esc(t('channels.alternativesHint'))}</p><div class="brand-platforms-grid">${alternatives.map((acc) => renderPlatformAccountCard({ brand, acc, allBrands: brands, busy })).join('')}</div></details>` : ''}` +
      `</div>` +
    `</section>`;
  }).join('');

  return `${renderToast(toast)}${toolbar}${createForm}<div class="brand-list">${cards}</div>`;
}
