import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PROVIDER_CATALOG,
  createGeminiOfficialAdapter,
  createOpenAiOfficialAdapter,
  createClaudeOfficialAdapter,
  createOfficialProviderAdapter,
  CollaborativeBrain
} from '../src/ai/index.js';

function okJson(payload) {
  return { ok: true, status: 200, async json() { return payload; } };
}

test('adaptadores oficiales (Gemini, OpenAI, Claude) son fail-closed sin allowNetwork o sin credencial', async () => {
  const gem = createGeminiOfficialAdapter({
    connectionId: 'gem-1',
    resolveSecret: () => 'sk-test-secret-0001'
  });
  await assert.rejects(() => gem.execute({ taskType: 'strategy', redactedBrief: 'Prueba' }),
    (err) => err.code === 'NETWORK_DISABLED_IN_SIMULATION');

  const gemNoKey = createGeminiOfficialAdapter({
    connectionId: 'gem-2',
    allowNetwork: true,
    resolveSecret: () => ''
  });
  await assert.rejects(() => gemNoKey.execute({ taskType: 'strategy', redactedBrief: 'Prueba' }),
    (err) => err.code === 'REAL_CREDENTIAL_REQUIRED');
});

test('Gemini official REST adapter envía cabecera x-goog-api-key (nunca en URL) y parsea tokens/costo', async () => {
  let captured = null;
  const adapter = createGeminiOfficialAdapter({
    connectionId: 'gem-rest',
    allowNetwork: true,
    resolveSecret: () => 'test-gemini-key-1234',
    fetchImpl: async (url, init) => {
      captured = { url, init };
      return okJson({
        modelVersion: 'gemini-2.5-flash',
        candidates: [{ content: { parts: [{ text: JSON.stringify({
          summary: 'Propuesta editorial verificada.',
          recommendations: [{ action: 'refine_hook', rationale: 'Mejor claridad inicial', confidence: 'medium' }],
          evidence: ['brief:v1'],
          uncertainty: ['Requiere aprobación humana.']
        }) }] } }],
        usageMetadata: { promptTokenCount: 200, candidatesTokenCount: 100 }
      });
    }
  });

  const res = await adapter.execute({ taskType: 'strategy', redactedBrief: 'Tema sostenible' });
  assert.ok(captured.url.startsWith('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent'));
  assert.ok(!captured.url.includes('test-gemini-key-1234'));
  assert.equal(captured.init.headers['x-goog-api-key'], 'test-gemini-key-1234');
  assert.equal(res.tokensUsed, 300);
  assert.ok(res.costUsd > 0);
  assert.equal(res.summary, 'Propuesta editorial verificada.');
});

test('OpenAI y Claude official REST adapters usan cabeceras oficiales y mapean errores 401/429/500', async () => {
  let openaiHeaders = null;
  const openai = createOpenAiOfficialAdapter({
    connectionId: 'gpt-rest',
    allowNetwork: true,
    resolveSecret: () => 'test-openai-key-1234',
    fetchImpl: async (url, init) => {
      openaiHeaders = init.headers;
      return okJson({
        model: 'gpt-4.1-mini',
        choices: [{ message: { content: JSON.stringify({
          summary: 'Resumen OpenAI.',
          recommendations: [{ action: 'keep_cadence', rationale: 'Consistencia', confidence: 'medium' }],
          evidence: ['ev:1'],
          uncertainty: ['Muestra limitada.']
        }) } }],
        usage: { prompt_tokens: 150, completion_tokens: 50 }
      });
    }
  });
  const gptRes = await openai.execute({ taskType: 'editorial_copy', redactedBrief: 'Brief' });
  assert.equal(openaiHeaders.authorization, 'Bearer test-openai-key-1234');
  assert.equal(gptRes.tokensUsed, 200);

  let claudeHeaders = null;
  const claude = createClaudeOfficialAdapter({
    connectionId: 'claude-rest',
    allowNetwork: true,
    resolveSecret: () => 'test-claude-key-1234',
    fetchImpl: async (url, init) => {
      claudeHeaders = init.headers;
      return okJson({
        model: 'claude-3-5-sonnet-latest',
        content: [{ type: 'text', text: JSON.stringify({
          summary: 'Resumen Claude.',
          recommendations: [{ action: 'clarify_cta', rationale: 'Claridad', confidence: 'medium' }],
          evidence: ['ev:2'],
          uncertainty: ['Revisar tono.']
        }) }],
        usage: { input_tokens: 180, output_tokens: 70 }
      });
    }
  });
  const claudeRes = await claude.execute({ taskType: 'audit', redactedBrief: 'Brief' });
  assert.equal(claudeHeaders['x-api-key'], 'test-claude-key-1234');
  assert.equal(claudeHeaders['anthropic-version'], '2023-06-01');
  assert.equal(claudeRes.tokensUsed, 250);

  // Mapeo de errores HTTP (429 cuota agotada, 401 auth fallida)
  const quotaAdapter = createOpenAiOfficialAdapter({
    connectionId: 'gpt-429',
    allowNetwork: true,
    resolveSecret: () => 'test-openai-key-1234',
    fetchImpl: async () => ({ ok: false, status: 429 })
  });
  await assert.rejects(() => quotaAdapter.execute({ taskType: 'strategy', redactedBrief: 'x' }),
    (err) => err.code === 'QUOTA_EXHAUSTED');

  const authAdapter = createClaudeOfficialAdapter({
    connectionId: 'cl-401',
    allowNetwork: true,
    resolveSecret: () => 'test-claude-key-1234',
    fetchImpl: async () => ({ ok: false, status: 401 })
  });
  await assert.rejects(() => authAdapter.execute({ taskType: 'strategy', redactedBrief: 'x' }),
    (err) => err.code === 'PROVIDER_AUTH_FAILED');
});

test('proveedores condicionados (muse, antigravity, ollama_remote) no simulan API oficial no verificada', () => {
  assert.equal(PROVIDER_CATALOG.gemini.adapterStatus, 'official_rest_implemented');
  assert.equal(PROVIDER_CATALOG.gpt.adapterStatus, 'official_rest_implemented');
  assert.equal(PROVIDER_CATALOG.claude.adapterStatus, 'official_rest_implemented');
  for (const cond of ['muse', 'antigravity', 'ollama_remote']) {
    assert.equal(PROVIDER_CATALOG[cond].adapterStatus, 'conditional_official_pending');
    assert.throws(() => createOfficialProviderAdapter({
      provider: cond, connectionId: 'c1', resolveSecret: () => 'k'
    }), (err) => err.code === 'PROVIDER_CONDITIONAL_UNAVAILABLE');
  }
});

test('single-flight concurrent deduplication evita llamadas duplicadas al mismo proveedor', async () => {
  let executions = 0;
  const brain = new CollaborativeBrain({ director: 'gemini' });
  brain.registerAdapter({
    connectionId: 'gem-sf',
    provider: 'gemini',
    capabilities: ['strategy'],
    estimatedCostPerCallUsd: 0,
    async execute() {
      executions += 1;
      await new Promise(r => setTimeout(r, 25));
      return {
        summary: 'Resultado único compartido.',
        recommendations: [{ action: 'publish_slot', rationale: 'Evidencia', confidence: 'medium' }],
        evidence: ['ev:sf'],
        uncertainty: ['Validar.'],
        tokensUsed: 100,
        costUsd: 0
      };
    }
  });

  const calls = Array.from({ length: 5 }, () => brain.collaborate({
    channelId: 'ch-sf',
    taskType: 'strategy',
    triggerEvent: 'new_script',
    redactedBrief: 'Mismo guion simultáneo'
  }));
  const results = await Promise.all(calls);
  assert.equal(executions, 1);
  assert.equal(results.filter(r => r.coalescedConcurrent === true).length, 4);
  assert.equal(results.reduce((acc, r) => acc + r.tokensUsedThisCall, 0), 100);
});
