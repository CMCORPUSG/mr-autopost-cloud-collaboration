import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { CollaborativeBrain, AiConnectionManager } from '../src/ai/index.js';

function makeMockAdapter(connectionId, provider, {
  capabilities = ['research', 'strategy', 'analytics', 'editorial_copy', 'learning'],
  cost = 0,
  summary = `Análisis de ${provider} con evidencia verificada.`,
  action = 'optimize_hook',
  evidence = ['metric:retencion-7d'],
  shouldFail = false
} = {}) {
  return {
    connectionId,
    provider,
    modelVersion: `${provider}-mock-v1`,
    capabilities,
    estimatedCostPerCallUsd: cost,
    async execute(task) {
      if (shouldFail) throw Object.assign(new Error('QUOTA_EXHAUSTED'), { code: 'QUOTA_EXHAUSTED' });
      return {
        modelVersion: `${provider}-mock-v1`,
        summary: task.round === 2 ? `Síntesis final (${provider}): ${summary}` : summary,
        recommendations: [{ action, rationale: `Basado en ${evidence.join(', ')}`, confidence: 'medium' }],
        evidence,
        uncertainty: ['Sujeto a revisión humana y muestra limitada.'],
        tokensUsed: 120,
        costUsd: cost
      };
    }
  };
}

test('Fase 02: cerebro funciona con 0 proveedores conectados (fallback determinista sin gastar tokens)', async () => {
  const brain = new CollaborativeBrain({ director: 'gemini' });
  const res = await brain.collaborate({
    channelId: 'ch-alpha',
    taskType: 'strategy',
    triggerEvent: 'new_script',
    redactedBrief: 'Guion sobre energías renovables en Latinoamérica'
  });

  assert.equal(res.mode, 'deterministic_fallback');
  assert.equal(res.tokensUsedThisCall, 0);
  assert.equal(res.costUsdThisCall, 0);
  assert.equal(res.selected.humanApprovalRequired, true);
  assert.equal(res.providersConsulted.length, 0);
});

test('Fase 02: bloquea inferencia en reposo (cron_tick, ui_poll, heartbeat) con cero tokens', async () => {
  const brain = new CollaborativeBrain({ director: 'gemini' });
  brain.registerAdapter(makeMockAdapter('gem-1', 'gemini'));

  for (const idleEvent of ['cron_tick', 'ui_poll', 'heartbeat', 'no_change']) {
    await assert.rejects(
      () => brain.collaborate({ channelId: 'ch-alpha', taskType: 'analytics', triggerEvent: idleEvent }),
      (err) => err.code === 'ZERO_IDLE_INFERENCE'
    );
  }
  const idle = brain.getIdleStatus();
  assert.equal(idle.idleTokensConsumed, 0);
  assert.equal(idle.idleCallsBlocked, 4);
});

test('Fase 02: Gemini dirige colaboración con GPT, Claude y Muse; máximo 2 rondas y caché anti-duplicados', async () => {
  const brain = new CollaborativeBrain({ director: 'gemini', maxRounds: 2 });
  brain.registerAdapter(makeMockAdapter('gem-1', 'gemini', { action: 'hook_question', evidence: ['ev-1', 'ev-2'] }));
  brain.registerAdapter(makeMockAdapter('gpt-1', 'gpt', { action: 'hook_story', evidence: ['ev-1'] }));
  brain.registerAdapter(makeMockAdapter('cla-1', 'claude', { action: 'hook_data', evidence: ['ev-2'] }));
  brain.registerAdapter(makeMockAdapter('mus-1', 'muse', { action: 'hook_visual', evidence: ['ev-3'] }));

  const first = await brain.collaborate({
    channelId: 'ch-alpha',
    taskType: 'strategy',
    triggerEvent: 'new_script',
    redactedBrief: 'Estrategia para serie educativa',
    collaborative: true,
    maxCollaborators: 4
  });

  assert.equal(first.mode, 'ai_collaborative');
  assert.equal(first.directorUsed, true);
  assert.equal(first.roundsExecuted, 2); // Divergencia en ronda 1 -> síntesis en ronda 2 (tope 2)
  assert.equal(first.providersConsulted.length, 4);
  assert.ok(first.contrast.corroboratedEvidence.length >= 2);
  assert.equal(first.fromCache, false);

  // Reintento con el mismo sourceDigest no consume tokens adicionales
  const cached = await brain.collaborate({
    channelId: 'ch-alpha',
    taskType: 'strategy',
    triggerEvent: 'new_script',
    redactedBrief: 'Estrategia para serie educativa',
    collaborative: true,
    maxCollaborators: 4
  });
  assert.equal(cached.fromCache, true);
  assert.equal(cached.tokensUsedThisCall, 0);
});

test('Fase 02: redistribución automática ante fallo o cuota agotada y rechazo de promesas de viralidad', async () => {
  const brain = new CollaborativeBrain({ director: 'gemini' });
  brain.registerAdapter(makeMockAdapter('gem-fail', 'gemini', { shouldFail: true }));
  brain.registerAdapter(makeMockAdapter('gpt-bad', 'gpt', { summary: 'Esto garantiza viralidad inmediata al 100% viral.' }));
  brain.registerAdapter(makeMockAdapter('cla-ok', 'claude', { summary: 'Recomendación prudente basada en retención histórica.' }));

  const res = await brain.collaborate({
    channelId: 'ch-alpha',
    taskType: 'analytics',
    triggerEvent: 'manual_review_requested',
    redactedBrief: 'Revisar caída de retención',
    collaborative: true,
    maxCollaborators: 2
  });

  assert.equal(res.failures.length, 1);
  assert.equal(res.failures[0].provider, 'gemini');
  assert.equal(res.selected.selectedProvider, 'claude');
});

test('Fase 03: múltiples conexiones por proveedor, AES-256-GCM, sin exponer secretos y revocación individual', async () => {
  const masterKey = randomBytes(32);
  const manager = new AiConnectionManager({ masterKey, instanceId: 'inst-private-01' });

  const c1 = manager.addConnection({
    connectionId: 'gem-acc-1',
    provider: 'gemini',
    label: 'Gemini Cuenta 1',
    authMode: 'api_byok',
    secret: 'sk-' + 'test-gemini-secret-001',
    capabilities: ['analytics', 'strategy'],
    allowedChannels: ['ch-a']
  });
  const c2 = manager.addConnection({
    connectionId: 'gem-acc-2',
    provider: 'gemini',
    label: 'Gemini Cuenta 2',
    authMode: 'api_byok',
    secret: 'sk-' + 'test-gemini-secret-002',
    capabilities: ['analytics', 'strategy'],
    allowedChannels: ['ch-a']
  });

  assert.equal(c1.hasEncryptedSecret, true);
  assert.equal(c1.secret, undefined);
  assert.equal(c1.encryptedSecret, undefined);
  assert.equal(manager.listConnections({ channelId: 'ch-a', provider: 'gemini' }).length, 2);
  assert.equal(manager.listConnections({ channelId: 'ch-b', provider: 'gemini' }).length, 0);

  // Descifrado solo en servidor
  assert.equal(manager.resolveSecretForExecution('gem-acc-1'), 'sk-' + 'test-gemini-secret-001');
  const testRes = await manager.testConnection('gem-acc-1');
  assert.equal(testRes.ok, true);
  assert.equal(testRes.tokensUsed, 0);

  // Revocación individual limpia el secreto y mantiene la segunda conexión activa
  manager.revokeConnection('gem-acc-1');
  assert.throws(() => manager.resolveSecretForExecution('gem-acc-1'), (err) => err.code === 'CONNECTION_UNAVAILABLE');
  assert.equal(manager.resolveSecretForExecution('gem-acc-2'), 'sk-' + 'test-gemini-secret-002');
});

test('Fase 03: rechaza sesiones privadas/cookies, OAuth sin inferencia, evasión de límites y gasto sin consentimiento', () => {
  const manager = new AiConnectionManager({ masterKey: randomBytes(32), instanceId: 'inst-01' });

  assert.throws(() => manager.addConnection({
    provider: 'claude', authMode: 'cookie_session', secret: 'fake-cookie-123456'
  }), (err) => err.code === 'UNOFFICIAL_SESSION_FORBIDDEN');

  assert.throws(() => manager.addConnection({
    provider: 'gpt', authMode: 'oauth_official', officialInferenceAuthorized: false
  }), (err) => err.code === 'OAUTH_INFERENCE_NOT_AUTHORIZED');

  assert.throws(() => manager.addConnection({
    provider: 'gemini', authMode: 'api_byok', secret: 'sk-' + 'valid-key-1234', circumventProviderLimits: true
  }), (err) => err.code === 'TOS_EVASION_FORBIDDEN');

  assert.throws(() => manager.addConnection({
    provider: 'gpt', authMode: 'api_byok', secret: 'sk-' + 'valid-key-1234', maxBudgetUsd: 10, spendAuthorized: false
  }), (err) => err.code === 'SPEND_CONSENT_REQUIRED');

  // Ollama remoto exige HTTPS autenticado
  assert.throws(() => manager.addConnection({
    provider: 'ollama_remote', authMode: 'api_byok', secret: 'tok-12345678', endpointUrl: 'http://localhost:11434'
  }), (err) => err.code === 'INSECURE_REMOTE_ENDPOINT');
});

test('Fase 03: cuota compartida por proyecto (Gemini + Antigravity) y reserva transaccional de presupuesto', async () => {
  const manager = new AiConnectionManager({ masterKey: randomBytes(32), instanceId: 'inst-01' });
  manager.addConnection({
    connectionId: 'gem-shared',
    provider: 'gemini',
    authMode: 'api_byok',
    secret: 'sk-' + 'gemini-shared-001',
    capabilities: ['strategy'],
    quotaScope: 'shared_org',
    billingProjectId: 'gcp-proj-shared-1',
    dailyCallLimit: 1,
    maxBudgetUsd: 0.5,
    spendAuthorized: true,
    spendConsentId: 'consent-budget-01'
  });
  manager.addConnection({
    connectionId: 'antigravity-shared',
    provider: 'antigravity',
    authMode: 'api_byok',
    secret: 'sk-' + 'antigravity-001',
    capabilities: ['strategy'],
    quotaScope: 'shared_org',
    billingProjectId: 'gcp-proj-shared-1',
    dailyCallLimit: 1,
    maxBudgetUsd: 0.5,
    spendAuthorized: true,
    spendConsentId: 'consent-budget-01'
  });

  const brain = new CollaborativeBrain({ director: 'gemini', connectionManager: manager });
  brain.registerAdapter(makeMockAdapter('gem-shared', 'gemini', { cost: 0.1 }));
  brain.registerAdapter(makeMockAdapter('antigravity-shared', 'antigravity', { cost: 0.1 }));

  const first = await brain.collaborate({
    channelId: 'ch-1',
    taskType: 'strategy',
    triggerEvent: 'new_script',
    redactedBrief: 'Primer guion con presupuesto',
    maxBudgetUsd: 0.2
  });
  assert.equal(first.selected.selectedProvider, 'gemini');

  // Al consumir 1 llamada del proyecto compartido, Antigravity en el mismo proyecto ya no tiene cuota
  const elig = manager.checkEligibility({ connectionId: 'antigravity-shared', channelId: 'ch-1', taskType: 'strategy' });
  assert.equal(elig.eligible, false);
  assert.equal(elig.reason, 'DAILY_CALL_QUOTA_EXCEEDED');
});

test('un único proveedor autorizado cubre sus tareas y una respuesta inválida no impide sustitución',async()=>{const b=new CollaborativeBrain();b.registerAdapter(makeMockAdapter('m','muse'));const one=await b.collaborate({channelId:'a',taskType:'strategy',triggerEvent:'explicit_user_action'});assert.equal(one.selected.selectedProvider,'muse');const c=new CollaborativeBrain();c.registerAdapter(makeMockAdapter('g','gemini',{summary:'Esto garantiza viralidad inmediata al 100% viral.'}));c.registerAdapter(makeMockAdapter('c','claude'));const x=await c.collaborate({channelId:'a',taskType:'strategy',triggerEvent:'explicit_user_action'});assert.equal(x.selected.selectedProvider,'claude');});
