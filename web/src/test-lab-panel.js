// Independent Real Publishing & Integration Verification Lab — MR AUTOPOST CLOUD
// Clearly separates non-publishing diagnostic checks from owner-authorized real publishing operations.
// NEVER executes real publishing automatically without explicit owner authorization + confirmation.

import { esc, card, button, badge, platformLogo } from './components.js';
import { t } from './i18n/index.js';

export const LAB_TEST_TYPES = Object.freeze([
  { id: 'connection_diag', label: '1. Diagnóstico de conexión', publishes: false },
  { id: 'permissions_check', label: '2. Verificación de permisos', publishes: false },
  { id: 'format_validation', label: '3. Validación de formato y metadatos', publishes: false },
  { id: 'media_recognition', label: '4. Prueba de reconocimiento multimedia', publishes: false },
  { id: 'ai_processing', label: '5. Prueba de procesamiento IA', publishes: false },
  { id: 'schedule_validation', label: '6. Validación del cronograma y ventana mínima', publishes: false },
  { id: 'real_transfer', label: '7. Transferencia real autorizada (privado)', publishes: true },
  { id: 'real_publish_now', label: '8. Publicación real inmediata autorizada', publishes: true },
  { id: 'real_schedule', label: '9. Programación real autorizada', publishes: true },
  { id: 'post_verify', label: '10. Verificación posterior de la publicación', publishes: false }
]);

function evidenceStateBadge(ev) {
  const st = ev?.publishState || ev?.scheduleState || ev?.transferState || ev?.state || 'checked';
  if (st === 'published' || st === 'published_confirmed') return badge(t('dashboard.publishedBadge'), 'ok');
  if (st === 'scheduled' || st === 'remote_scheduled') return badge(t('dashboard.scheduledBadge'), 'info');
  if (st === 'transferred' || st === 'private_or_uploaded') return badge('Private / Uploaded', 'warn');
  if (st === 'creator_inbox_pending') return badge('Creator Inbox', 'warn');
  if (st === 'failed' || st === 'action_required') return badge(t('brain.failed'), 'bad');
  return badge('Local Check', 'neutral');
}

export function renderTestLabPanel({
  brand = null,
  accounts = [],
  pieces = [],
  labState = {},
  ownerAuthStatus = null,
  busy = false
} = {}) {
  if (!brand) {
    return `<div class="page-head"><div><h1>${esc(t('lab.title'))}</h1><p class="sub">${esc(t('lab.subtitle'))}</p></div></div>` +
      card(t('lab.noActiveChannel'), `<p class="hint">${esc(t('lab.noActiveChannelHint'))}</p>`, { acciones: button(t('common.goToChannels'), { accion: 'go:canales' }) });
  }

  const platform = labState.platform || 'youtube';
  const pieceKey = labState.pieceKey || pieces[0]?.key || '';
  const selectedPiece = pieces.find((p) => p.key === pieceKey) || pieces[0] || null;
  const selectedAccount = accounts.find((a) => a.platform === platform);
  const mode = labState.expressMode !== false ? 'express' : 'full';
  const testType = labState.testType || 'connection_diag';
  const scheduleMode = labState.scheduleMode || 'now';
  const preflight = labState.preflight || null;
  const evidences = Array.isArray(labState.evidences) ? labState.evidences : [];
  const recognition = labState.recognition || null;
  const ownerUnlocked = Boolean(ownerAuthStatus?.unlocked);

  const pieceOptions = pieces.length
    ? pieces.map((p) => `<option value="${esc(p.key)}" ${p.key === selectedPiece?.key ? 'selected' : ''}>${esc(p.label)} (${esc(p.format || 'reel')})</option>`).join('')
    : `<option value="">${esc(t('recognition.emptyPrompt'))}</option>`;

  const netCards = ['youtube', 'facebook', 'instagram', 'tiktok'].map((net) => {
    const acc = accounts.find((a) => a.platform === net);
    const active = net === platform;
    return `<button type="button" class="lab-net-pill ${active ? 'is-selected' : ''}" data-action="lab-select-net:${esc(net)}">${platformLogo(net, net)}<span>${esc(net.toUpperCase())}</span>${badge(acc?.power === 'ON' ? t('common.on') : t('common.off'), acc?.power === 'ON' ? 'ok' : 'neutral')}</button>`;
  }).join('');

  const typeOptions = LAB_TEST_TYPES.map((lt) =>
    `<option value="${esc(lt.id)}" ${lt.id === testType ? 'selected' : ''}>${esc(lt.label)}${lt.publishes ? ' [PUBLISH]' : ' [CHECK]'}</option>`
  ).join('');

  const preflightOk = Boolean(preflight?.canPublishReal);
  const canPublishReal = Boolean(preflightOk && ownerUnlocked && selectedPiece && selectedAccount?.power === 'ON');

  const controlsHtml =
    `<div class="lab-controls-grid">` +
      `<div class="lab-field-group">` +
        `<label>${esc(t('app.activeChannel'))}<input type="text" value="${esc(brand.name)}" readonly></label>` +
        `<label>${esc(t('channels.activeDestination'))}<input type="text" value="${esc(selectedAccount?.accountName || selectedAccount?.accountId || t('common.disconnected'))}" readonly></label>` +
        `<label>${esc(t('transfers.tablePiece'))}<select id="labPieceKey">${pieceOptions}</select></label>` +
        `<label>Test Type<select id="labTestType">${typeOptions}</select></label>` +
      `</div>` +
      `<div class="lab-field-group">` +
        `<label>Copy Mode<select id="labCopyMode"><option value="existing" ${labState.copyMode !== 'manual' ? 'selected' : ''}>Existing AI Copy</option><option value="manual" ${labState.copyMode === 'manual' ? 'selected' : ''}>Manual Express Copy</option></select></label>` +
        `<label>Title<input id="labTitle" type="text" maxlength="100" value="${esc(labState.title ?? '')}" placeholder="${esc(t('lab.titlePlaceholder'))}"></label>` +
        `<label>Description<textarea id="labDescription" rows="3" maxlength="2200" placeholder="${esc(t('lab.descPlaceholder'))}">${esc(labState.description ?? '')}</textarea></label>` +
        `<div class="row">` +
          `<label>${esc(t('transfers.tableTime'))}<select id="labScheduleMode"><option value="now" ${scheduleMode === 'now' ? 'selected' : ''}>Now</option><option value="5m" ${scheduleMode === '5m' ? 'selected' : ''}>+5m</option><option value="15m" ${scheduleMode === '15m' ? 'selected' : ''}>+15m</option><option value="30m" ${scheduleMode === '30m' ? 'selected' : ''}>+30m</option><option value="60m" ${scheduleMode === '60m' ? 'selected' : ''}>+1h</option><option value="custom" ${scheduleMode === 'custom' ? 'selected' : ''}>${esc(t('schedule.customDate'))}</option></select></label>` +
          `<label>Visibility<select id="labVisibility"><option value="private" ${labState.visibility === 'private' ? 'selected' : ''}>Private</option><option value="unlisted" ${labState.visibility === 'unlisted' ? 'selected' : ''}>Unlisted</option><option value="public" ${labState.visibility === 'public' ? 'selected' : ''}>Public</option></select></label>` +
        `</div>` +
        `${scheduleMode === 'custom'
          ? `<div class="row"><label>Date<input id="labDate" type="date" value="${esc(labState.customDate || '')}"></label><label>Time<input id="labTime" type="time" value="${esc(labState.customTime || '')}"></label></div>`
          : ''}` +
        `${platform === 'youtube'
          ? `<div class="lab-yt-declarations">` +
              `<label class="muse-web-check"><input id="labYtKids" type="checkbox" ${labState.audienceMadeForKids ? 'checked' : ''}> ${esc(t('schedule.madeForKids'))}</label>` +
              `<label class="muse-web-check"><input id="labYtSynthetic" type="checkbox" ${labState.containsSyntheticMedia ? 'checked' : ''}> ${esc(t('schedule.syntheticMedia'))}</label>` +
              `<label class="muse-web-check"><input id="labYtPaidPromo" type="checkbox" ${labState.hasPaidProductPlacement ? 'checked' : ''}> ${esc(t('schedule.paidPromo'))}</label>` +
              `<label class="muse-web-check"><input id="labYtAckDecl" type="checkbox" ${labState.declarationsConfirmed ? 'checked' : ''}> ${esc(t('schedule.youtubeDeclarations'))}</label>` +
              `<label class="muse-web-check"><input id="labAllowNoSrt" type="checkbox" ${labState.allowWithoutSrtForLab ? 'checked' : ''}> ${esc(t('schedule.musicOnlyFlag'))}</label>` +
            `</div>`
          : ''}` +
      `</div>` +
    `</div>`;

  const preflightBox = preflight
    ? `<div class="muse-web-box" data-lab-preflight="true">` +
        `<div class="row between"><strong>Preflight</strong>${badge(preflight.canPublishReal ? t('common.available') : t('common.pending'), preflight.canPublishReal ? 'ok' : 'warn')}</div>` +
        `<small class="hint">${esc(preflight.contract?.reason || (preflight.contract?.authorized ? 'OK' : 'Unauthorized'))} · ${esc(preflight.formatCompatibility?.message || t('common.nd'))}</small>` +
        `${preflight.auditNotice ? `<p class="hint"><strong>YouTube:</strong> ${esc(preflight.auditNotice)}</p>` : ''}` +
      `</div>`
    : '';

  const recBox = recognition
    ? `<div class="muse-web-box" data-lab-recognition="true"><strong>${esc(recognition.recognitionMode || t('common.nd'))}:</strong><p class="hint">${esc(recognition.factualContext || recognition.message || '')}</p></div>`
    : '';

  const evidenceRows = evidences.length
    ? `<div class="exec-list" data-lab-evidence="true">${evidences.slice().reverse().map((ev) =>
        `<div class="exec-list-row">` +
          `<div>` +
            `<strong>${platformLogo(ev.platform || platform)} ${esc((ev.platform || platform).toUpperCase())} · ${esc(ev.operationLabel || ev.testType || 'Check')}</strong>` +
            `<small>${esc(ev.requestedAt || t('common.nd'))} · ${esc(String(ev.durationMs ?? 0))} ms</small>` +
            `<small>${esc(t('transfers.tableRemoteId'))}: <code>${esc(ev.remoteId || t('common.nd'))}</code> · ${esc(ev.publishState || t('common.nd'))}</small>` +
            `${ev.remoteUrl ? `<small><a href="${esc(ev.remoteUrl)}" target="_blank" rel="noopener noreferrer">${esc(ev.remoteUrl)}</a></small>` : ''}` +
            `${ev.failureReason ? `<small>${esc(ev.failureReason)}</small>` : ''}` +
          `</div>` +
          `${evidenceStateBadge(ev)}` +
        `</div>`
      ).join('')}</div>`
    : `<p class="hint">${esc(t('lab.noEvidences'))}</p>`;

  return `<div class="page-head"><div><h1>${esc(t('lab.title'))}</h1><p class="sub">${esc(t('lab.subtitle'))}</p></div>` +
    `<div class="row">${badge(mode === 'express' ? 'Express' : 'Full', 'info')}${badge(ownerUnlocked ? t('common.available') : t('common.pendingApproval'), ownerUnlocked ? 'ok' : 'warn')}</div></div>` +
    `<div class="lab-net-strip" role="group" aria-label="${esc(t('transfers.tableNetwork'))}">${netCards}</div>` +
    card(t('lab.title'), controlsHtml + preflightBox + recBox, {
      acciones:
        button(t('lab.validatePreflight'), { accion: 'lab-preflight', disabled: busy }) +
        button(t('lab.recognizeMedia'), { accion: 'lab-recognize', disabled: busy || !selectedPiece }) +
        button(t('lab.executeReal'), { accion: 'lab-execute-real', variante: 'primary', disabled: busy || !canPublishReal }) +
        button(t('lab.verifyRemote'), { accion: 'lab-verify-remote', disabled: busy }),
      clase: 'exec-panel'
    }) +
    card(t('history.title'), evidenceRows, { clase: 'exec-panel' });
}
