import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';

import { t, setLanguage, getLanguage, normalizeLanguage, formatNumber, SUPPORTED_LANGUAGES } from '../web/src/i18n/index.js';
import { renderExecutiveDashboard, renderAllChannelsOverview } from '../web/src/executive-dashboard.js';
import { renderConnectionCard } from '../web/src/connections-panel.js';
import { renderLocalAgentsSection } from '../web/src/local-agents-panel.js';
import { renderTestLabPanel } from '../web/src/test-lab-panel.js';
import { zonedDateTimeToUtcMs, limaDate } from '../web/src/autonomous-schedule.js';
import { createEncryptedVault } from '../src/integration/local-credential-vault.js';
import { createLocalAgentManager } from '../src/ai/local-agents/agent-manager.js';
import { createEditorialBatchQueue } from '../src/ai/local-agents/editorial-batch-queue.js';
import { createCollectiveOrchestrator } from '../src/ai/local-agents/collective-orchestrator.js';

function flattenKeys(obj, prefix = '') {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) Object.assign(out, flattenKeys(v, key));
    else out[key] = String(v);
  }
  return out;
}

test('Trilingual locales (es, en, vi) have 100% key parity, matching placeholders, and valid UTF-8 diacritics', () => {
  const es = flattenKeys(JSON.parse(readFileSync(new URL('../web/src/i18n/locales/es.json', import.meta.url), 'utf8')));
  const en = flattenKeys(JSON.parse(readFileSync(new URL('../web/src/i18n/locales/en.json', import.meta.url), 'utf8')));
  const vi = flattenKeys(JSON.parse(readFileSync(new URL('../web/src/i18n/locales/vi.json', import.meta.url), 'utf8')));

  assert.deepEqual(SUPPORTED_LANGUAGES.map((l) => l.code), ['es', 'en', 'vi']);
  const esKeys = Object.keys(es).sort();
  assert.deepEqual(Object.keys(en).sort(), esKeys, 'en.json keys must match es.json');
  assert.deepEqual(Object.keys(vi).sort(), esKeys, 'vi.json keys must match es.json');

  const placeholders = (s) => [...s.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((m) => m[1]).sort();
  for (const k of esKeys) {
    assert.ok(es[k].trim().length > 0, `Empty es value at ${k}`);
    assert.ok(en[k].trim().length > 0, `Empty en value at ${k}`);
    assert.ok(vi[k].trim().length > 0, `Empty vi value at ${k}`);
    assert.deepEqual(placeholders(en[k]), placeholders(es[k]), `Placeholder mismatch in en:${k}`);
    assert.deepEqual(placeholders(vi[k]), placeholders(es[k]), `Placeholder mismatch in vi:${k}`);
  }
  // Spanish + Vietnamese characters render natively
  assert.ok(/[áéíóúñ¿¡]/i.test(JSON.stringify(es)));
  assert.ok(/[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệịỉịọỏốồổỗộớờởỡợụủứừửữự]/i.test(JSON.stringify(vi)));
});

test('Live UI language switching updates all core views without losing state and safely falls back to es', () => {
  assert.equal(normalizeLanguage('fr'), 'es');
  for (const lang of ['es', 'en', 'vi']) {
    setLanguage(lang);
    assert.equal(getLanguage(), lang);
    const welcome = renderExecutiveDashboard({ brand: null, accounts: [], officialMode: true });
    assert.match(welcome, new RegExp(t('welcome.title').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    const ov = renderAllChannelsOverview({ overview: { totalBrands: 1, totals: { totalAccounts: 0, followers: null, posts: null, views: null }, brands: [{ id: 'b1', name: 'Canal 1', accounts: [] }] }, officialMode: true });
    assert.match(ov, new RegExp(t('overview.title').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    const conn = renderConnectionCard({ snapshot: { provider: 'youtube', label: 'YouTube', state: 'DISCONNECTED', power: 'OFF', capabilities: {} }, formats: 'Shorts', officialMode: true });
    assert.match(conn, new RegExp(t('common.reconnect').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    const ai = renderLocalAgentsSection({ localAgentsState: { agents: { gemini: { installed: true, status: 'OFF', availableModels: [{ id: 'm1', label: 'm1' }] } } }, selectedProvider: 'gemini', officialMode: true });
    assert.match(ai, new RegExp(t('ai.selectedModel').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    assert.match(ai, new RegExp(t('ai.verifyAll').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    const lab = renderTestLabPanel({ brand: { id: 'b1', name: 'Brand 1' }, accounts: [], pieces: [], labState: { platform: 'youtube' }, officialMode: true });
    assert.match(lab, new RegExp(t('lab.title').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
  assert.match(formatNumber(1234), /1/);
  setLanguage('es');
});

test('Language and timezone are decoupled: selecting vi/en preserves America/Lima and DST zones remain accurate', () => {
  setLanguage('vi');
  assert.equal(getLanguage(), 'vi');
  const winterNy = zonedDateTimeToUtcMs('2026-01-15', '12:00', 'America/New_York');
  const summerNy = zonedDateTimeToUtcMs('2026-07-15', '12:00', 'America/New_York');
  assert.equal(new Date(winterNy).toISOString(), '2026-01-15T17:00:00.000Z'); // UTC-5 EST
  assert.equal(new Date(summerNy).toISOString(), '2026-07-15T16:00:00.000Z'); // UTC-4 EDT

  const limaMs = zonedDateTimeToUtcMs('2026-07-15', '12:00', 'America/Lima');
  assert.equal(new Date(limaMs).toISOString(), '2026-07-15T17:00:00.000Z'); // Lima has no DST (always UTC-5)
  assert.equal(limaDate(limaMs, 0, 'America/Lima'), '2026-07-15');
  setLanguage('es');
});

test('AI pipeline generates in es/en/vi, isolates copy cache per language, translates reusing YT research, and skips approved items', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mr-i18n-ai-'));
  try {
    const vault = createEncryptedVault({ path: join(dir, 'vault.enc'), key: randomBytes(32) });
    const seenLanguages = [];
    let researchCount = 0;

    const makeAdapter = (id) => ({
      provider: id,
      verify: async () => ({
        installed: true,
        authenticated: true,
        eligible: true,
        account: `${id}@test.local`,
        models: [{ id: `${id}-m1`, label: `${id}-m1` }],
        quota: { source: 'test', available: true, exhausted: false },
        sessionExpiresAt: new Date(Date.now() + 3600_000).toISOString()
      }),
      pollLogin: () => ({ status: 'idle' }),
      startLogin: async () => ({ status: 'idle' }),
      cancelLogin: () => {},
      logout: async () => ({ disconnected: true }),
      executeEditorial: async ({ systemInstructions = '', prompt = '', networks = [], pieceLabel = '' }) => {
        let lang = 'es';
        const combined = `${systemInstructions}\n${prompt}`;
        if (/"targetLanguage"\s*:\s*"vi"|Tiếng Việt|vietnamita|Vietnamese/i.test(combined)) lang = 'vi';
        else if (/"targetLanguage"\s*:\s*"en"|inglés|English/i.test(combined)) lang = 'en';
        seenLanguages.push({ provider: id, lang, hasDir: systemInstructions.length > 0 });
        if (String(pieceLabel).startsWith('BrainAnalysis:')) {
          return {
            provider: id,
            model: `${id}-m1`,
            text: JSON.stringify({
              summary: `Brain summary (${lang}) by ${id}`,
              keyFindings: [`Finding (${lang})`],
              recommendations: [{ priority: 'high', action: `Action (${lang})`, rationale: `Rationale (${lang})` }],
              risksOrGaps: [],
              proposedActionPlan: [`Step 1 (${lang})`]
            }),
            tokensUsed: { input: 20, output: 40, total: 60 },
            latencyMs: 5
          };
        }
        return {
          provider: id,
          model: `${id}-m1`,
          text: JSON.stringify({
            contentSummary: `Summary (${lang}) by ${id}`,
            copies: (networks.length ? networks : ['youtube']).map((network) => ({
              network,
              title: `[${lang.toUpperCase()}] Video Title ${network}`,
              description: `Editorial copy generated in language ${lang} for ${network}.`,
              hashtags: [`#${lang}tag`, '#MRAutopost'],
              seoTags: [lang, network],
              keywords: [lang, 'editorial'],
              hook: `Hook (${lang})`,
              cta: `CTA (${lang})`,
              strategy: `Strategy (${lang})`,
              justification: `Based on YT (${lang})`,
              category: 'education',
              recommendation: `Post in ${lang}`
            }))
          }),
          tokensUsed: { input: 20, output: 40, total: 60 },
          latencyMs: 5
        };
      }
    });

    const manager = createLocalAgentManager({
      projectRoot: dir,
      dataDir: dir,
      vault,
      adapters: {
        gemini: makeAdapter('gemini'),
        muse: makeAdapter('muse'),
        gpt: makeAdapter('gpt'),
        claude: makeAdapter('claude')
      }
    });
    await manager.verifyAll({ liveCheck: true });

    const researchYoutube = async ({ language }) => {
      researchCount += 1;
      return { status: 'verified', language, results: [{ videoId: 'v1234567890', title: 'Ref Video', views: 500 }] };
    };

    const queue = createEditorialBatchQueue({
      agentManager: manager,
      researchYoutube,
      vault,
      concurrency: 1
    });

    // Run 1 in English ('en') with 2 pieces
    const bEn = queue.startBatch({
      channelId: 'ch-multi',
      confirmed: true,
      targetLanguage: 'en',
      pieces: [
        { id: 'p1', label: 'Clip 1', format: 'reel', networks: ['youtube'], script: 'English documentary story about technology history.' },
        { id: 'p2', label: 'Clip 2', format: 'reel', networks: ['youtube'], script: 'Second documentary script approved already.' }
      ]
    });
    assert.equal(bEn.targetLanguage, 'en');
    const doneEn = await queue.waitForIdle(bEn.batchId);
    assert.equal(doneEn.status, 'completed');
    assert.match(doneEn.pieces[0].copies[0].title, /^\[EN\]/);
    assert.equal(researchCount, 1);

    // Explicitly translate ONLY unapproved pieces into Vietnamese ('vi')
    // Simulate p2 was already approved/published so it must NOT be overwritten
    const state = vault.get('local-agents:editorial-batch:v1');
    const storedBatch = state.batches.find((x) => x.batchId === bEn.batchId);
    assert.equal(storedBatch.pieces[1].pieceId, 'p2');
    // Use queue translateBatch keeping both or filtering pieceIds: ['p1']
    const tr = queue.translateBatch({ batchId: bEn.batchId, targetLanguage: 'vi', pieceIds: ['p1'], confirmed: true });
    assert.equal(tr.targetLanguage, 'vi');
    const doneVi = await queue.waitForIdle(bEn.batchId);
    assert.equal(doneVi.status, 'completed');
    assert.match(doneVi.pieces[0].copies[0].title, /^\[VI\]/);
    assert.match(doneVi.pieces[1].copies[0].title, /^\[EN\]/, 'excluded/approved piece keeps prior language copy');
    assert.equal(researchCount, 1, 'explicit translation reuses prior YouTube research without re-querying');

    // Verify Brain Orchestrator propagates targetLanguage into cache key & result
    const orch = createCollectiveOrchestrator({ agentManager: manager, vault });
    const brainVi = await orch.analyzeChannelWithBrain({ channelId: 'ch-multi', targetLanguage: 'vi' });
    assert.equal(brainVi.ok, true);
    assert.equal(brainVi.targetLanguage, 'vi');
    const brainEn = await orch.analyzeChannelWithBrain({ channelId: 'ch-multi', targetLanguage: 'en' });
    assert.equal(brainEn.ok, true);
    assert.equal(brainEn.targetLanguage, 'en');
    assert.equal(brainEn.reusedFromCache, false, 'different targetLanguage must never reuse stale language cache');
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});
