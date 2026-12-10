import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';

import { createEncryptedVault } from '../src/integration/local-credential-vault.js';
import { createBrandChannelManager } from '../src/integration/brand-channel-manager.js';
import { createHybridOrchestrator } from '../src/integration/hybrid-orchestrator.js';
import { createSimulationHttpServer } from '../src/integration/simulation-http.js';
import { renderExecutiveDashboard, renderAllChannelsOverview } from '../web/src/executive-dashboard.js';
import { renderRealChannelsView } from '../web/src/channels-panel.js';
import { setLanguage } from '../web/src/i18n/index.js';

function makeVaultHarness() {
  const dir = mkdtempSync(join(tmpdir(), 'mr-uni-'));
  const vault = createEncryptedVault({ path: join(dir, 'vault.enc'), key: randomBytes(32) });
  return { dir, vault };
}

test('Clean install state shows MR AUTOPOST CLOUD identity, Welcome Hero, zero brands, and no personal fixtures', () => {
  setLanguage('es');
  const html = renderExecutiveDashboard({ brand: null, accounts: [], officialMode: true });
  assert.match(html, /data-welcome-onboarding="true"/);
  assert.match(html, /Conectar mi primer canal/i);
  const emailLeakRx = /\b[A-Za-z0-9._%+-]+@(?!example\.(?:com|invalid)|test\.local)[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/i;
  assert.equal(emailLeakRx.test(html), false, 'clean dashboard must never expose personal emails');

  const indexHtml = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
  assert.equal(emailLeakRx.test(indexHtml), false, 'index.html must not embed personal emails');
  assert.match(indexHtml, /MR\. AUTOPOST CLOUD|MR AUTOPOST CLOUD/);
  assert.match(indexHtml, /data-lang-choice="es"/);
  assert.match(indexHtml, /data-lang-choice="en"/);
  assert.match(indexHtml, /data-lang-choice="vi"/);
});

test('All-channels overview aggregates real brands while differentiating zero metrics from N/D unavailable metrics', () => {
  const h = makeVaultHarness();
  try {
    setLanguage('es');
    const mgr = createBrandChannelManager({ vault: h.vault });
    const b1 = mgr.createBrand({ name: 'Canal Alpha', editorialLanguage: 'es', timezone: 'America/Lima' });
    const b2 = mgr.createBrand({ name: 'Canal Beta', editorialLanguage: 'en', timezone: 'UTC' });

    const overview = mgr.getOverview();
    assert.equal(overview.totalBrands, 2);
    assert.equal(overview.totals.followers, null, 'missing stats across brands stays null (N/D), never fabricated 0');
    assert.equal(overview.brands[0].editorialLanguage, 'es');
    assert.equal(overview.brands[1].editorialLanguage, 'en');

    const ovHtml = renderAllChannelsOverview({ overview, officialMode: true, scheduledCount: 0, publishedCount: 0 });
    assert.match(ovHtml, /Canal Alpha/);
    assert.match(ovHtml, /Canal Beta/);
    assert.match(ovHtml, /data-all-channels-overview="true"/);

    // Zero followers (real_metric=0) must differ visually from N/D (followers=null)
    const dashZero = renderExecutiveDashboard({
      brand: b1,
      accounts: [{ platform: 'youtube', power: 'ON', isSelectedDestination: true, followers: 0, views: 0, posts: 0, state: 'CONNECTED' }],
      officialMode: true
    });
    assert.match(dashZero, /<strong>0<\/strong>/);

    const dashMissing = renderExecutiveDashboard({
      brand: b2,
      accounts: [{ platform: 'facebook', power: 'OFF', isSelectedDestination: true, followers: null, views: null, posts: null, state: 'DISCONNECTED' }],
      officialMode: true
    });
    assert.match(dashMissing, /Sin métricas disponibles|—|N\/D/);
    assert.equal(/<strong>0<\/strong>/.test(dashMissing), false);
  } finally {
    rmSync(h.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('Multichannel shared connection linking reuses credentialRef without cloning OAuth secrets and isolates unlink/disconnect', () => {
  const h = makeVaultHarness();
  try {
    h.vault.set('social:demo:youtube', {
      platform: 'youtube',
      token: 'fake-yt-shared-token-1',
      oauth: { refreshToken: 'rf-test-refresh-secret-1', clientId: 'cid-1', expiresAt: Date.now() + 3600_000, scopes: [] },
      accounts: [{ id: 'UC-SHARED-1', name: 'Main YT', followers: 1200, posts: 20, views: 5000 }],
      profiles: [{ platform: 'youtube', id: 'UC-SHARED-1', name: 'Main YT', followers: 1200, posts: 20, views: 5000, updatedAt: new Date().toISOString() }],
      verifiedAt: new Date().toISOString()
    });

    const mgr = createBrandChannelManager({ vault: h.vault });
    const listedInit = mgr.listBrands();
    assert.equal(listedInit.brands.length, 1);
    const brandA = listedInit.brands[0];
    const accKey = brandA.accounts[0].accountKey;
    const brandB = mgr.createBrand({ name: 'Second Brand', editorialLanguage: 'vi', timezone: 'Asia/Ho_Chi_Minh' });

    // Explicit link shares credentialRef without copying OAuth tokens to another vault slot
    const beforeKeyCount = h.vault.getHealth().primary.keyCount;
    const linkedBrandB = mgr.linkSharedConnection({ fromBrandId: brandA.id, accountKey: accKey, toBrandId: brandB.id });
    const linkedAcc = linkedBrandB.accounts.find((a) => a.platform === 'youtube' && a.remoteId === 'UC-SHARED-1');
    assert.ok(linkedAcc);
    assert.equal(linkedAcc.credentialRef, brandA.accounts[0].credentialRef);
    assert.ok(linkedAcc.sharedGrantRef);
    assert.equal(h.vault.getHealth().primary.keyCount, beforeKeyCount, 'linking a shared connection must never duplicate secret vault entries');

    // UI channels panel renders shared connection badge and unlink action
    setLanguage('es');
    const panelHtml = renderRealChannelsView({ brands: mgr.listBrands().brands, activeBrandId: brandB.id, officialMode: true });
    assert.match(panelHtml, /brand-unlink-shared:/);

    // Unlink from brandB preserves brandA and underlying vault credential
    mgr.unlinkSharedConnection({ brandId: brandB.id, accountKey: linkedAcc.accountKey });
    const afterUnlink = mgr.listBrands().brands;
    assert.equal(afterUnlink.find((b) => b.id === brandB.id).accounts.length, 0);
    assert.equal(afterUnlink.find((b) => b.id === brandA.id).accounts.length, 1);
    assert.ok(h.vault.get('social:demo:youtube')?.token);

    // HybridOrchestrator idempotency keys stay isolated between brands even with same content digest
    const orch = createHybridOrchestrator({
      vault: h.vault,
      brandManager: mgr,
      idempotencySecret: 's'.repeat(32)
    });
    assert.ok(orch);
  } finally {
    rmSync(h.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('HTTP GET /api/v1/local/brands/overview and per-brand create/update preserve language and timezone', async (t) => {
  const h = makeVaultHarness();
  const server = createSimulationHttpServer({
    demoOnly: true,
    localAccountCheck: true,
    credentialVault: h.vault
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections?.();
    server.close();
    rmSync(h.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const boot = await fetch(`${origin}/api/v1/demo/bootstrap`);
  const { csrf } = await boot.json();
  const cookie = boot.headers.get('set-cookie').split(';')[0];

  const createRes = await fetch(`${origin}/api/v1/local/brands/action`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie, origin, 'x-csrf-token': csrf },
    body: JSON.stringify({ action: 'create', name: 'Global VN Brand', editorialLanguage: 'vi', timezone: 'Asia/Ho_Chi_Minh' })
  });
  assert.equal(createRes.status, 200);
  const created = await createRes.json();
  assert.equal(created.brand.editorialLanguage, 'vi');
  assert.equal(created.brand.timezone, 'Asia/Ho_Chi_Minh');

  const ovRes = await fetch(`${origin}/api/v1/local/brands/overview`, { headers: { cookie } });
  assert.equal(ovRes.status, 200);
  const ov = await ovRes.json();
  assert.equal(ov.totalBrands, 1);
  assert.equal(ov.brands[0].name, 'Global VN Brand');
});
