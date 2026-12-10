import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';

import { createOwnerApprovalAuth } from '../src/integration/owner-approval-auth.js';
import { redactSecrets, redactErrorObject } from '../src/core/redaction.js';
import { redactDiagnosticLine } from '../src/ai/local-agents/rpc-stdio.js';
import { createAutomationRegistry, EXECUTION_PRIORITY } from '../src/core/automation-contracts.js';
import { createLocalAgentManager } from '../src/ai/local-agents/agent-manager.js';
import { buildZeroCostEnv, isIsolatedInstall } from '../src/ai/local-agents/binary-detector.js';
import { createEncryptedVault } from '../src/integration/local-credential-vault.js';
import { createSimulationHttpServer } from '../src/integration/simulation-http.js';
import { exportCollaboratorCopy, auditExportDirectory } from '../scripts/export-collaborator-copy.mjs';

test('OwnerApprovalAuth enforces 5-attempt lockout on confirmRecovery without exposing vault secrets', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mr-auth-lock-'));
  try {
    const auth = createOwnerApprovalAuth({ approvalPath: join(dir, 'owner-approval-auth.json') });
    auth.setup({ newKey: 'SecretOwner123!', confirmKey: 'SecretOwner123!' });
    auth.requestRecovery();
    for (let i = 0; i < 4; i++) {
      assert.throws(
        () => auth.confirmRecovery({ recoveryCode: 'BADCODE', newKey: 'NewOwnerSecret99!', confirmKey: 'NewOwnerSecret99!' }),
        (err) => err.code === 'RECOVERY_CODE_INVALID'
      );
    }
    // 5th attempt triggers lockout and invalidates pending recovery code
    assert.throws(
      () => auth.confirmRecovery({ recoveryCode: 'BADCODE', newKey: 'NewOwnerSecret99!', confirmKey: 'NewOwnerSecret99!' }),
      (err) => err.code === 'OWNER_RECOVERY_LOCKED'
    );
    assert.throws(
      () => auth.confirmRecovery({ recoveryCode: 'ANY', newKey: 'NewOwnerSecret99!', confirmKey: 'NewOwnerSecret99!' }),
      (err) => err.code === 'OWNER_RECOVERY_LOCKED'
    );
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('Secret redaction scrubs tokens, OAuth secrets, API keys, and Windows user paths cleanly', () => {
  const oa = ['ya', '29.super-secret-oauth-token'].join('');
  const sk = ['sk-', 'proj-1234567890abcdef'].join('');
  const rf = ['1', '//verysecretrefreshtoken'].join('');
  const ak = ['AI', 'zaSyDummySecretValue1234567890123'].join('');
  const sample = `Error at C:\\Users\\owner_private\\secret via Bearer ${oa} and key ${sk} and refresh_token=${rf}`;
  const scrubbed = redactSecrets(sample);
  assert.equal(scrubbed.includes('owner_private'), false);
  assert.equal(scrubbed.includes('super-secret-oauth-token'), false);
  assert.equal(scrubbed.includes('1234567890abcdef'), false);
  assert.equal(scrubbed.includes('verysecretrefreshtoken'), false);

  const errObj = redactErrorObject(Object.assign(new Error(`Failed for X:\\MR AUTOPOST CLOUD\\tokens apiKey=${ak}`), { code: 'TEST_ERR', status: 502 }));
  assert.equal(errObj.message.includes('DummySecretValue'), false);
  assert.equal(errObj.message.includes('MR AUTOPOST CLOUD'), false);

  const rpcKey = ['sk-', 'test-123456789012345'].join('');
  const rpcLine = redactDiagnosticLine(`Bearer abcdefghijklmnopqrstuvwxyz ${rpcKey}`);
  assert.equal(rpcLine.includes('abcdefghijklmnopqrstuvwxyz'), false);
  assert.equal(rpcLine.includes('123456789012345'), false);
});

test('Modular bot/automation architecture starts with 0 bots, enforces tier priority & isolation, and rejects prohibited actions', () => {
  const registry = createAutomationRegistry();
  assert.equal(registry.listAdapters().length, 0);
  assert.deepEqual(EXECUTION_PRIORITY, ['official_api', 'official_connector', 'permitted_automation', 'human_intervention']);

  assert.throws(
    () => registry.registerAdapter({ adapterId: 'bad-bot', tier: 'permitted_automation', capabilities: ['captcha_bypass'], requiresExplicitOwnerAuth: true }),
    (err) => err.code === 'AUTOMATION_PROHIBITED_CAPABILITY'
  );
  assert.throws(
    () => registry.registerAdapter({ adapterId: 'cookie-bot', tier: 'permitted_automation', capabilities: ['cookie_extraction'], requiresExplicitOwnerAuth: true }),
    (err) => err.code === 'AUTOMATION_PROHIBITED_CAPABILITY'
  );

  const reg = registry.registerAdapter({
    adapterId: 'meta-suite-helper',
    name: 'Meta Business Suite Helper',
    tier: 'permitted_automation',
    allowedActions: ['open_draft_caption_form'],
    maxRetries: 2,
    requiresExplicitOwnerAuth: true
  });
  assert.equal(reg.priorityRank, 2);

  assert.throws(
    () => registry.enqueueJob({ channelId: 'ch-1', userId: 'u-1', tier: 'permitted_automation', action: 'open_draft_caption_form', prevalidated: false, authorizedByOwner: true }),
    (err) => err.code === 'AUTOMATION_PREVALIDATION_REQUIRED'
  );
  assert.throws(
    () => registry.enqueueJob({ channelId: 'ch-1', userId: 'u-1', tier: 'permitted_automation', action: 'open_draft_caption_form', prevalidated: true, authorizedByOwner: false }),
    (err) => err.code === 'AUTOMATION_AUTHORIZATION_REQUIRED'
  );

  const job = registry.enqueueJob({
    channelId: 'ch-1',
    userId: 'u-1',
    adapterId: 'meta-suite-helper',
    action: 'open_draft_caption_form',
    prevalidated: true,
    authorizedByOwner: true
  });
  assert.equal(job.state, 'authorized');

  assert.throws(
    () => registry.pauseJob(job.operationId, { channelId: 'ch-2', userId: 'u-1' }),
    (err) => err.code === 'AUTOMATION_CHANNEL_ISOLATION_VIOLATION'
  );

  registry.recordExecutionAttempt(job.operationId, { channelId: 'ch-1', userId: 'u-1', ok: true, evidence: { postDraftUrl: 'https://business.facebook.com/draft/1' } });
  const verified = registry.recordVerification(job.operationId, { channelId: 'ch-1', userId: 'u-1', verified: true, detail: 'Draft verified' });
  assert.equal(verified.state, 'verified');
});

test('.env.example exists cleanly with placeholders only and zero real secrets', () => {
  const envPath = new URL('../.env.example', import.meta.url);
  assert.equal(existsSync(envPath), true);
  const content = readFileSync(envPath, 'utf8');
  const secretRx = new RegExp(`(?:${['ya', '29\\.'].join('')}|${['1', '//'].join('')}|${['sk-', 'proj-'].join('')}|${['AI', 'za'].join('')}[0-9A-Za-z_-]{20}|GOCSPX-)`);
  assert.equal(secretRx.test(content), false);
});

test('Isolated collaborator install starts all 4 AIs OFF, blocks inherited host sessions/env vars, and isolates storage to .runtime', async () => {
  const root = mkdtempSync(join(tmpdir(), 'mr-isolated-ai-'));
  try {
    writeFileSync(join(root, '.mr-collaborator-isolated'), JSON.stringify({ isolated: true }), 'utf8');
    const hostAppData = join(root, 'host-localappdata');
    mkdirSync(hostAppData, { recursive: true });
    const fakeEnv = {
      LOCALAPPDATA: hostAppData,
      OPENAI_API_KEY: ['sk-', 'proj-shouldbestripped1234567890'].join(''),
      ANTHROPIC_API_KEY: ['sk-', 'ant-shouldbestripped1234567890'].join(''),
      GEMINI_API_KEY: ['AI', 'zaSyShouldBeStripped1234567890123'].join(''),
      CODEX_HOME: 'C:\\Users\\fakeowner\\.codex',
      CLAUDE_CONFIG_DIR: 'C:\\Users\\fakeowner\\.claude',
      GEMINI_HOME: 'C:\\Users\\fakeowner\\.gemini',
      TUNNEL_TOKEN: 'secret-tunnel-token-should-strip'
    };

    assert.equal(isIsolatedInstall(root, fakeEnv), true);
    const cleaned = buildZeroCostEnv(fakeEnv);
    for (const key of ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'CODEX_HOME', 'CLAUDE_CONFIG_DIR', 'GEMINI_HOME', 'TUNNEL_TOKEN']) {
      assert.equal(Object.hasOwn(cleaned, key), false, `${key} must be stripped`);
    }

    const mgr = createLocalAgentManager({
      projectRoot: root,
      env: fakeEnv,
      detectImpl: async (provider) => ({
        provider,
        installed: true,
        binaryPath: `C:\\official\\${provider}.exe`,
        harnessPath: provider === 'gemini' ? 'C:\\official\\localharness_external.exe' : null,
        source: 'existing_system_c',
        version: '1.0.0',
        reusedExisting: true
      })
    });

    const initial = mgr.getStatus();
    assert.equal(initial.readyCount, 0);
    for (const id of ['gemini', 'muse', 'gpt', 'claude']) {
      assert.equal(initial.agents[id].status, 'OFF');
      assert.equal(initial.agents[id].power, 'OFF');
      assert.equal(initial.agents[id].authenticated, false);
      assert.equal(initial.agents[id].account, null);
      assert.equal(initial.agents[id].plan, null);
    }

    // Even after verifyAll(), isolated mode must NOT reuse host Codex/Claude/Gemini/Muse sessions!
    const afterVerify = await mgr.verifyAll({ liveCheck: false });
    assert.equal(afterVerify.readyCount, 0);
    for (const id of ['gemini', 'muse', 'gpt', 'claude']) {
      assert.equal(afterVerify.agents[id].authenticated, false, `${id} must stay unauthenticated without explicit user login`);
      assert.equal(afterVerify.agents[id].account, null);
      assert.equal(afterVerify.agents[id].plan, null);
      assert.notEqual(afterVerify.agents[id].status, 'ON');
    }

    // Isolated storage must reside under <projectRoot>/.runtime/local-agents, NEVER host LOCALAPPDATA
    assert.equal(existsSync(join(root, '.runtime', 'local-agents')), true);
    assert.equal(existsSync(join(hostAppData, 'MR AUTOPOST CLOUD')), false);
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('Isolated simulation server starts with all 4 social networks, Zernio, and Cloudflare disconnected and zero brands', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mr-isolated-srv-'));
  const vault = createEncryptedVault({ path: join(dir, 'connections.enc'), key: randomBytes(32) });
  const srv = createSimulationHttpServer({
    demoOnly: true,
    localAccountCheck: true,
    credentialVault: vault,
    autoStartMonitor: false,
    autoStartMuseConnector: false
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const port = srv.address().port;
    const origin = `http://127.0.0.1:${port}`;
    const bootRes = await fetch(`${origin}/api/v1/demo/bootstrap`);
    const cookie = bootRes.headers.get('set-cookie').split(';')[0];

    const [brandsRes, connRes, zernioRes, agentsRes] = await Promise.all([
      fetch(`${origin}/api/v1/local/brands`, { headers: { cookie } }),
      fetch(`${origin}/api/v1/local/connections?channelId=demo`, { headers: { cookie } }),
      fetch(`${origin}/api/v1/local/zernio/status`, { headers: { cookie } }),
      fetch(`${origin}/api/v1/local/agents/status`, { headers: { cookie } })
    ]);

    const brands = await brandsRes.json();
    const conns = await connRes.json();
    const zernio = await zernioRes.json();
    const agents = await agentsRes.json();

    assert.deepEqual(brands.brands, []);
    for (const net of ['youtube', 'facebook', 'instagram', 'tiktok']) {
      const c = conns.connections.find((x) => x.provider === net);
      assert.ok(c, `connection entry for ${net} expected`);
      assert.equal(c.power, 'OFF');
      assert.deepEqual(c.accounts, []);
    }
    assert.equal(zernio.connected, false);
    assert.deepEqual(zernio.accounts, []);
    assert.equal(agents.cloudflareTunnel.enabled, false);
    assert.equal(agents.cloudflareTunnel.state, 'OFF');
    assert.equal(agents.readyCount, 0);
  } finally {
    srv.closeAllConnections?.();
    await new Promise((r) => srv.close(r));
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('exportCollaboratorCopy exports clean isolated tree and blocks on leaked secrets, Google OAuth IDs, emails, or extra patterns', () => {
  const srcDir = mkdtempSync(join(tmpdir(), 'mr-exp-src-'));
  const dstDir = join(tmpdir(), `mr-exp-dst-${Date.now()}`);
  const blockedDst = join(tmpdir(), `mr-exp-blk-${Date.now()}`);
  try {
    mkdirSync(join(srcDir, 'src'), { recursive: true });
    mkdirSync(join(srcDir, '.runtime', 'credentials'), { recursive: true });
    writeFileSync(join(srcDir, 'src', 'clean.js'), 'export const appName = "MR AUTOPOST CLOUD";\n', 'utf8');
    writeFileSync(join(srcDir, '.env'), `SECRET_KEY=${['sk-', 'proj-supersecret12345678901234'].join('')}\n`, 'utf8');
    writeFileSync(join(srcDir, '.runtime', 'credentials', 'connections.enc'), 'encrypted-bytes', 'utf8');

    const res = exportCollaboratorCopy({ sourceDir: srcDir, targetDir: dstDir });
    assert.equal(res.ok, true);
    assert.equal(existsSync(join(dstDir, '.mr-collaborator-isolated')), true);
    assert.equal(existsSync(join(dstDir, '.env')), false);
    assert.equal(existsSync(join(dstDir, '.runtime', 'credentials', 'connections.enc')), false);

    // Injecting a fake leaked token, Google OAuth ID, and real email into destination triggers audit failure
    writeFileSync(join(dstDir, 'src', 'leak.js'), `const k = "${['sk-', 'proj-AbCdEf123456789012345678'].join('')}";\n`, 'utf8');
    writeFileSync(join(dstDir, 'src', 'oauth.js'), `const cid = "${['1234567890-abc123def456', '.apps.googleusercontent.com'].join('')}";\n`, 'utf8');
    writeFileSync(join(dstDir, 'src', 'mail.js'), `const e = "${['person', '@', 'gmail.com'].join('')}";\n`, 'utf8');
    const badAudit = auditExportDirectory(dstDir, {
      extraForbiddenPatterns: [{ name: 'custom_owner_term', pattern: 'custom_secret_brand', flags: 'i' }]
    });
    assert.equal(badAudit.ok, false);
    assert.ok(badAudit.findings.some((f) => f.kind === 'openai_key'));
    assert.ok(badAudit.findings.some((f) => f.kind === 'google_oauth_client_id'));
    assert.ok(badAudit.findings.some((f) => f.kind === 'real_email_leak'));

    // Export blocks and removes destination when source contains forbidden custom pattern
    writeFileSync(join(srcDir, 'src', 'bad.js'), 'export const tag = "custom_secret_brand";\n', 'utf8');
    assert.throws(
      () => exportCollaboratorCopy({
        sourceDir: srcDir,
        targetDir: blockedDst,
        extraForbiddenPatterns: [{ name: 'custom_owner_term', pattern: 'custom_secret_brand', flags: 'i' }]
      }),
      (err) => err.message.includes('COLLABORATOR_EXPORT_AUDIT_FAILED')
    );
    assert.equal(existsSync(blockedDst), false, 'failed export must remove incomplete destination directory');
  } finally {
    rmSync(srcDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    rmSync(dstDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    rmSync(blockedDst, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});
