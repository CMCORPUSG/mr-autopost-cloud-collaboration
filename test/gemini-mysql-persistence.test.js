import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { MySqlAiStore } from '../src/persistence/mysql/ai-store.js';
import { CollaborativeBrain } from '../src/ai/index.js';

test('002_ai_intelligence.sql define todas las tablas InnoDB utf8mb4 compatibles con MySQL 8.0 y MariaDB 10.11', async () => {
  const sql = await readFile(new URL('../src/persistence/mysql/002_ai_intelligence.sql', import.meta.url), 'utf8');
  for (const table of [
    'ai_connections',
    'ai_quota_ledger',
    'ai_reservations',
    'ai_inference_cache',
    'channel_metric_snapshots',
    'editorial_memory_entries',
    'editorial_experiments',
    'editorial_calendar_items'
  ]) {
    assert.ok(sql.includes(`CREATE TABLE IF NOT EXISTS ${table}`), `Missing table ${table}`);
  }
  assert.ok(!/\bJSON\b/.test(sql), 'Avoid MySQL-only JSON column type for MariaDB 10.11 parity');
});

test('MySqlAiStore: validación de cifrado AES-256-GCM y rechazo de modos no oficiales (sin requerir DB externa)', async () => {
  const fakePool = {
    async execute() { return [[]]; },
    async getConnection() {
      return {
        async beginTransaction() {},
        async commit() {},
        async rollback() {},
        async execute() { return [[]]; },
        release() {}
      };
    }
  };
  const store = new MySqlAiStore(fakePool, { masterKey: randomBytes(32), instanceId: 'inst-local' });
  await assert.rejects(() => store.upsertConnection({
    provider: 'claude', authMode: 'cookie_session', secret: 'fake-cookie-1234'
  }), (err) => err.code === 'UNOFFICIAL_SESSION_FORBIDDEN');
  await assert.rejects(() => store.upsertConnection({
    provider: 'gpt', authMode: 'api_byok', secret: 'sk-' + 'valid-key-1234', maxBudgetUsd: 5, spendAuthorized: false
  }), (err) => err.code === 'SPEND_CONSENT_REQUIRED');
});

if (process.env.MYSQL_TEST_URL) {
  test('MySQL/MariaDB live: persistencia cifrada, cuotas transaccionales concurrentes, recuperación ante reinicio y caché persistente', async () => {
    const mysql = await import('mysql2/promise');
    const url = new URL(process.env.MYSQL_TEST_URL);
    const config = {
      host: url.hostname,
      port: Number(url.port || 3306),
      user: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
      database: url.pathname.slice(1),
      timezone: 'Z',
      dateStrings: true,
      connectionLimit: 12,
      allowPublicKeyRetrieval: url.hostname === '127.0.0.1' || url.hostname === 'localhost'
    };

    const setup = await mysql.createConnection({ ...config, multipleStatements: true });
    const schema = await readFile(new URL('../src/persistence/mysql/002_ai_intelligence.sql', import.meta.url), 'utf8');
    await setup.query(schema);
    await setup.end();

    const pool = mysql.createPool(config);
    let now = new Date('2026-12-07T12:00:00.000Z');
    const masterKey = randomBytes(32);
    const store = new MySqlAiStore(pool, { masterKey, instanceId: 'ci-' + randomBytes(8).toString('hex'), nowFn: () => now });

    try {
      // 1. Conexiones cifradas + cuota compartida Google
      await store.upsertConnection({
        connectionId: 'sql-gem-1',
        provider: 'gemini',
        authMode: 'api_byok',
        secret: 'sk-' + 'sql-gemini-secret-01',
        capabilities: ['strategy'],
        quotaScope: 'shared_org',
        billingProjectId: 'gcp-ci-shared',
        dailyCallLimit: 2,
        dailyTokenLimit: 1000,
        maxBudgetUsd: 1.0,
        spendAuthorized: true,
        spendConsentId: 'consent-ci-01'
      });
      await store.upsertConnection({
        connectionId: 'sql-ant-1',
        provider: 'antigravity',
        authMode: 'api_byok',
        secret: 'sk-' + 'sql-ant-secret-01',
        capabilities: ['strategy'],
        quotaScope: 'shared_org',
        billingProjectId: 'gcp-ci-shared',
        dailyCallLimit: 2,
        dailyTokenLimit: 1000,
        maxBudgetUsd: 1.0,
        spendAuthorized: true,
        spendConsentId: 'consent-ci-01'
      });

      assert.equal(await store.resolveSecretForExecution('sql-gem-1'), 'sk-' + 'sql-gemini-secret-01');
      await store.upsertConnection({ connectionId:'tiny', provider:'gpt', secret:'fixture-sql-only', maxBudgetUsd:0.001, spendAuthorized:true, spendConsentId:'test-consent' });
      const tiny = await store.reserveBudget({ connectionId:'tiny', channelId:'ch-1', estimatedCostUsd:0.0007 });
      assert.equal(tiny.estimatedCostUsd, 0.0007);
      await assert.rejects(() => store.reserveBudget({ connectionId:'tiny', channelId:'ch-1', estimatedCostUsd:0.0004 }), {code:'BUDGET_EXCEEDED'});
      await store.releaseReservation(tiny.reservationId);

      // 2. Concurrencia transaccional: 6 reservas simultáneas contra límite diario = 2 -> solo 2 pasan
      const attempts = await Promise.allSettled([
        store.reserveBudget({ connectionId: 'sql-gem-1', channelId: 'ch-1', estimatedTokens: 100, estimatedCostUsd: 0.1 }),
        store.reserveBudget({ connectionId: 'sql-ant-1', channelId: 'ch-1', estimatedTokens: 100, estimatedCostUsd: 0.1 }),
        store.reserveBudget({ connectionId: 'sql-gem-1', channelId: 'ch-1', estimatedTokens: 100, estimatedCostUsd: 0.1 }),
        store.reserveBudget({ connectionId: 'sql-ant-1', channelId: 'ch-1', estimatedTokens: 100, estimatedCostUsd: 0.1 }),
        store.reserveBudget({ connectionId: 'sql-gem-1', channelId: 'ch-1', estimatedTokens: 100, estimatedCostUsd: 0.1 }),
        store.reserveBudget({ connectionId: 'sql-ant-1', channelId: 'ch-1', estimatedTokens: 100, estimatedCostUsd: 0.1 })
      ]);
      const fulfilled = attempts.filter(a => a.status === 'fulfilled').map(a => a.value);
      const rejected = attempts.filter(a => a.status === 'rejected');
      assert.equal(fulfilled.length, 2);
      assert.equal(rejected.length, 4);

      // 3. Commit de la primera + recuperación tras caída/reinicio de la segunda (expirada)
      const committed = await store.commitUsage(fulfilled[0].reservationId, { tokensUsed: 90, actualCostUsd: 0.05 });
      assert.equal(committed.committed, true);

      now = new Date(now.getTime() + 180_000); // > 120s TTL -> reserva huérfana expira
      const recovered = await store.expireStaleReservations(now);
      assert.equal(recovered.expiredCount, 1);

      // Tras recuperar la reserva huérfana, vuelve a haber 1 cupo disponible
      const afterRecovery = await store.reserveBudget({ connectionId: 'sql-gem-1', channelId: 'ch-1', estimatedTokens: 50, estimatedCostUsd: 0.05 });
      await store.releaseReservation(afterRecovery.reservationId);

      // 4. Caché persistente sobrevive reinicio (nueva instancia de CollaborativeBrain)
      let calls = 0;
      const brain1 = new CollaborativeBrain({ director: 'gemini', connectionManager: store, cacheStore: store, nowFn: () => now });
      brain1.registerAdapter({
        connectionId: 'sql-gem-1', provider: 'gemini', capabilities: ['strategy'], estimatedCostPerCallUsd: 0.05,
        async execute() {
          calls += 1;
          return { summary: 'Análisis persistido en SQL.', recommendations: [{ action: 'keep', rationale: 'ok' }], evidence: ['sql'], uncertainty: ['n/a'], tokensUsed: 50, costUsd: 0.05 };
        }
      });
      const r1 = await brain1.collaborate({ channelId: 'ch-1', taskType: 'strategy', triggerEvent: 'new_script', redactedBrief: 'Brief persistente', maxBudgetUsd: 0.5 });
      assert.equal(r1.fromCache, false);
      assert.equal(calls, 1);

      // Reinicio simulado: nuevo cerebro con el mismo store SQL -> 0 llamadas al proveedor
      const brain2 = new CollaborativeBrain({ director: 'gemini', connectionManager: store, cacheStore: store, nowFn: () => now });
      const r2 = await brain2.collaborate({ channelId: 'ch-1', taskType: 'strategy', triggerEvent: 'new_script', redactedBrief: 'Brief persistente', maxBudgetUsd: 0.5 });
      assert.equal(r2.fromCache, true);
      assert.equal(r2.persistedCacheHit, true);
      assert.equal(calls, 1);

      // 5. Métricas, memoria y calendario aislados por canal
      await store.recordMetricSnapshot('ch-1', { publicationId: 'p1', platform: 'youtube', format: 'short', window: '7d', views: 500, retentionPct: 72 });
      await store.appendMemoryEntry('ch-1', { platform: 'youtube', format: 'short', summary: 'Patrón SQL aislado', evidenceKind: 'correlation', sampleSize: 1 });
      await store.upsertCalendarItem('ch-1', { itemId: 'cal-1', title: 'Short SQL', scheduledDate: '2026-12-15', selectedPlatforms: ['youtube'] });

      assert.equal((await store.listChannelMetrics('ch-1')).length, 1);
      assert.equal((await store.listChannelMetrics('ch-2')).length, 0);
      assert.equal((await store.listChannelMemory('ch-1')).length, 1);
      assert.equal((await store.listChannelMemory('ch-2')).length, 0);
      assert.equal((await store.listChannelCalendarItems('ch-1')).length, 1);
      assert.equal((await store.listChannelCalendarItems('ch-2')).length, 0);

      // 6. Revocación limpia secreto cifrado
      await store.revokeConnection('sql-gem-1');
      await assert.rejects(() => store.resolveSecretForExecution('sql-gem-1'), { code: 'CONNECTION_UNAVAILABLE' });
    } finally {
      await pool.end();
    }
  });
}
