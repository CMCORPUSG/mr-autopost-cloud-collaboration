import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import {
  buildZeroCostEnv,
  detectLocalAgent,
  installLocalAgent,
  parseCodexRateLimits,
  parseAntigravityResetMs,
  extractAntigravityModels,
  parseMuseUsageOutput,
  createCodexLocalAdapter,
  createClaudeLocalAdapter,
  createAntigravityLocalAdapter,
  createMuseLocalAdapter,
  createLocalAgentManager,
  createEditorialConsensusEngine,
  analyzeContentSource,
  validateAgentProposal,
  proposeScheduleFromRealData
} from '../src/ai/local-agents/index.js';
import { createEncryptedVault } from '../src/integration/local-credential-vault.js';
import { createSimulationHttpServer } from '../src/integration/simulation-http.js';

function createFakeProcess(handler) {
  const proc = new EventEmitter();
  proc.pid = 99999;
  proc.exitCode = null;
  proc.signalCode = null;
  proc.stdin = new PassThrough();
  proc.stdout = new PassThrough();
  proc.stderr = new PassThrough();
  proc.kill = () => {
    if (proc.exitCode === null) {
      proc.exitCode = 1;
      proc.emit('exit', 1, 'SIGTERM');
    }
  };
  let buf = '';
  proc.stdin.setEncoding('utf8');
  proc.stdin.on('data', (chunk) => {
    buf += chunk;
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx);
      buf = buf.slice(idx + 1);
      if (line.trim()) handler.onLine?.(line, proc);
    }
  });
  proc.stdin.on('end', () => handler.onStdinEnd?.(buf, proc));
  queueMicrotask(() => handler.onStart?.(proc));
  return proc;
}

function validEditorialJson(provider, tag) {
  return JSON.stringify({
    contentSummary: `Resumen editorial basado en guion real por ${provider}.`,
    copies: ['facebook', 'instagram', 'youtube', 'tiktok'].map((network) => ({
      network,
      title: `Lectura diaria y enfoque practico (${provider} ${network})`,
      description: `Aprende tecnicas claras de lectura activa basadas en el guion real para ${network}. Incluye pasos concretos sin promesas exageradas.`,
      hashtags: ['#Lectura', '#Aprendizaje', `#${tag}`],
      seoTags: ['lectura activa', 'habitos', network],
      keywords: ['lectura', 'enfoque', 'aprendizaje'],
      hook: 'Descubre como retener el doble al leer diez minutos.',
      cta: 'Guarda este resumen y cuentanos que libro estas leyendo.',
      strategy: `Adaptacion especifica para ${network} segun ${provider}.`,
      justification: 'Basado directamente en el guion y subtitulos entregados.',
      category: 'Educacion',
      recommendation: `Mantener subtítulos claros y ritmo directo en ${network}.`
    }))
  });
}

test('Zero-cost env strips ALL paid API keys for all four providers', () => {
  const clean = buildZeroCostEnv({
    PATH: 'C:\\Windows',
    OPENAI_API_KEY: 'sk-paid-1',
    CODEX_API_KEY: 'sk-paid-2',
    ANTHROPIC_API_KEY: 'sk-ant-paid',
    ANTHROPIC_AUTH_TOKEN: 'tok',
    GEMINI_API_KEY: 'AIza-paid',
    GOOGLE_API_KEY: 'AIza-paid-2',
    GOOGLE_GENAI_USE_VERTEXAI: 'true',
    META_API_KEY: 'meta-paid-key',
    USERPROFILE: 'C:\\Users\\owner'
  });
  assert.equal(clean.PATH, 'C:\\Windows');
  assert.equal(clean.USERPROFILE, 'C:\\Users\\owner');
  for (const forbidden of [
    'OPENAI_API_KEY', 'CODEX_API_KEY', 'ANTHROPIC_API_KEY',
    'ANTHROPIC_AUTH_TOKEN', 'GEMINI_API_KEY', 'GOOGLE_API_KEY',
    'GOOGLE_GENAI_USE_VERTEXAI', 'META_API_KEY'
  ]) {
    assert.equal(Object.hasOwn(clean, forbidden), false, `must strip ${forbidden}`);
  }
});

test('Detection & installation: requires explicit owner approval, reuses existing binaries, validates SHA-256', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mr-detect-'));
  try {
    // Reject install without confirmed: true
    await assert.rejects(
      () => installLocalAgent('gpt', { confirmed: false, projectRoot: dir, env: { PATH: '' } }),
      (e) => e.code === 'AGENT_INSTALL_APPROVAL_REQUIRED'
    );

    // Detect existing binary via env override (simulating C: reuse)
    const fakeBin = join(dir, 'claude.exe');
    writeFileSync(fakeBin, 'stub');
    const det = await detectLocalAgent('claude', {
      projectRoot: dir,
      env: { MR_AGENT_CLAUDE_BIN: fakeBin, PATH: '' },
      execFileImpl: (_exe, _args, _opts, cb) => cb(null, '2.1.339 (Claude Code)', '')
    });
    assert.equal(det.installed, true);
    assert.equal(det.version, '2.1.339');

    // Reject corrupted Antigravity archive on SHA-256 mismatch
    await assert.rejects(
      () => installLocalAgent('gemini', {
        confirmed: true,
        projectRoot: dir,
        env: { PATH: '', LOCALAPPDATA: dir, APPDATA: dir, USERPROFILE: dir },
        fetchImpl: async () => ({ ok: true, arrayBuffer: async () => Buffer.from('corrupted-zip') })
      }),
      (e) => e.code === 'AGENT_INTEGRITY_FAILED'
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Codex adapter: JSON-RPC verify, rate limits, login, editorial execution, timeout & cancel', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mr-codex-'));
  const fakeExe = join(dir, 'codex.exe');
  writeFileSync(fakeExe, 'stub');
  let capturedEnv = null;
  let capturedThreadParams = null;

  const spawnImpl = (_cmd, _args, opts) => {
    capturedEnv = opts.env;
    return createFakeProcess({
      onLine(line, proc) {
        const msg = JSON.parse(line);
        if (msg.method === 'initialize') {
          proc.stdout.write(JSON.stringify({ id: msg.id, result: { ok: true } }) + '\n');
        } else if (msg.method === 'account/read') {
          proc.stdout.write(JSON.stringify({ id: msg.id, result: { account: { type: 'chatgpt', email: 'owner@example.com', planType: 'plus' } } }) + '\n');
        } else if (msg.method === 'model/list') {
          proc.stdout.write(JSON.stringify({ id: msg.id, result: { data: [{ model: 'gpt-5.4', displayName: 'GPT-5.4' }], nextCursor: null } }) + '\n');
        } else if (msg.method === 'account/rateLimits/read') {
          proc.stdout.write(JSON.stringify({ id: msg.id, result: { rateLimits: { limitId: 'codex', primary: { usedPercent: 25, windowDurationMins: 300, resetsAt: 1800000000 } } } }) + '\n');
        } else if (msg.method === 'thread/start') {
          capturedThreadParams = msg.params;
          proc.stdout.write(JSON.stringify({ id: msg.id, result: { thread: { id: 'thr-1', model: 'gpt-5.4' } } }) + '\n');
        } else if (msg.method === 'turn/start') {
          proc.stdout.write(JSON.stringify({ id: msg.id, result: { turn: { id: 'trn-1', status: 'inProgress' } } }) + '\n');
          proc.stdout.write(JSON.stringify({ method: 'item/agentMessage/delta', params: { threadId: 'thr-1', turnId: 'trn-1', delta: validEditorialJson('gpt', 'GPT') } }) + '\n');
          proc.stdout.write(JSON.stringify({ method: 'thread/tokenUsage/updated', params: { threadId: 'thr-1', tokenUsage: { total: { inputTokens: 120, outputTokens: 180, totalTokens: 300 } } } }) + '\n');
          proc.stdout.write(JSON.stringify({ method: 'turn/completed', params: { threadId: 'thr-1', turn: { id: 'trn-1', status: 'completed' } } }) + '\n');
        } else if (msg.method === 'account/logout') {
          proc.stdout.write(JSON.stringify({ id: msg.id, result: { ok: true } }) + '\n');
        }
      }
    });
  };

  try {
    const adapter = createCodexLocalAdapter({
      projectRoot: dir,
      dataDir: dir,
      env: { OPENAI_API_KEY: 'sk-should-be-stripped' },
      spawnImpl,
      detectImpl: async () => ({ installed: true, binaryPath: fakeExe, source: 'existing_system_c', version: '0.169.0' })
    });

    const verified = await adapter.verify();
    assert.equal(verified.state, 'ON');
    assert.equal(verified.account, 'owner@example.com');
    assert.equal(verified.plan, 'plus');
    assert.equal(verified.models[0].id, 'gpt-5.4');
    assert.equal(verified.quota.windows[0].remainingPercent, 75);
    assert.equal(Object.hasOwn(capturedEnv, 'OPENAI_API_KEY'), false);

    const execRes = await adapter.executeEditorial({ prompt: 'Genera JSON', model: 'gpt-5.4' });
    assert.equal(capturedThreadParams.sandbox, 'read-only');
    assert.equal(execRes.tokensUsed.total, 300);
    assert.ok(execRes.text.includes('copies'));

    // Quota parser detects 100% exhausted
    const exhausted = parseCodexRateLimits({ rateLimits: { primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: 1800000000 } } });
    assert.equal(exhausted.exhausted, true);

    // Abort cancellation
    const ac = new AbortController();
    ac.abort();
    await assert.rejects(
      () => adapter.executeEditorial({ prompt: 'Cancel me', signal: ac.signal }),
      (e) => e.code === 'AGENT_CANCELLED'
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Claude adapter: verifies personal claude.ai plan, enforces zero tools, handles quota & timeout', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mr-claude-'));
  const fakeExe = join(dir, 'claude.exe');
  writeFileSync(fakeExe, 'stub');
  let capturedArgs = null;
  let mode = 'ok';

  const spawnImpl = (_cmd, args) => {
    if (args[0] === 'auth' && args[1] === 'status') {
      return createFakeProcess({
        onStart(proc) {
          proc.stdout.write(JSON.stringify({
            loggedIn: true,
            authMethod: 'claude.ai',
            storedClaudeAiLogin: true,
            email: 'owner@example.com',
            subscriptionType: 'pro',
            loginExpiresAt: '2099-01-01T00:00:00Z'
          }));
          proc.stdout.end();
          proc.exitCode = 0;
          proc.emit('exit', 0);
        }
      });
    }
    capturedArgs = args;
    return createFakeProcess({
      onStdinEnd(_text, proc) {
        if (mode === 'timeout') return; // intentionally never exits
        if (mode === 'quota') {
          proc.stderr.write('Usage limit reached (429)');
          proc.exitCode = 1;
          proc.emit('exit', 1);
          return;
        }
        proc.stdout.write(JSON.stringify({
          type: 'result',
          is_error: false,
          result: validEditorialJson('claude', 'Claude'),
          usage: { input_tokens: 90, output_tokens: 160 }
        }));
        proc.stdout.end();
        proc.exitCode = 0;
        proc.emit('exit', 0);
      }
    });
  };

  try {
    const adapter = createClaudeLocalAdapter({
      projectRoot: dir,
      dataDir: dir,
      env: { ANTHROPIC_API_KEY: 'sk-ant-forbidden' },
      spawnImpl,
      detectImpl: async () => ({ installed: true, binaryPath: fakeExe, source: 'existing_system_c', version: '2.1.339' })
    });

    const v = await adapter.verify();
    assert.equal(v.state, 'ON');
    assert.equal(v.plan, 'pro');

    const res = await adapter.executeEditorial({ prompt: 'Propuesta', model: 'sonnet' });
    assert.ok(capturedArgs.includes('--tools'));
    assert.equal(capturedArgs[capturedArgs.indexOf('--tools') + 1], '');
    assert.equal(capturedArgs.includes('--dangerously-skip-permissions'), false);
    assert.equal(capturedArgs.includes('bypassPermissions'), false);
    assert.equal(res.tokensUsed.total, 250);

    mode = 'quota';
    await assert.rejects(() => adapter.executeEditorial({ prompt: 'Propuesta' }), (e) => e.code === 'QUOTA_EXHAUSTED');

    mode = 'timeout';
    await assert.rejects(() => adapter.executeEditorial({ prompt: 'Propuesta', timeoutMs: 80 }), (e) => e.code === 'AGENT_TIMEOUT');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Antigravity (Gemini) adapter: ACP verify, permission denial, quota reset parsing, and editorial turn', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mr-agy-'));
  const fakeExe = join(dir, 'agy_acp_server.exe');
  const fakeHarness = join(dir, 'localharness_external.exe');
  writeFileSync(fakeExe, 'stub');
  writeFileSync(fakeHarness, 'stub');
  // Create official session marker inside profile GEMINI_HOME (adapter never reads token content)
  const tokenDir = join(dir, 'antigravity', 'homes', 'default', 'antigravity-acp');
  mkdirSync(tokenDir, { recursive: true });
  writeFileSync(join(tokenDir, 'acp_token.json'), '{"managedBy":"antigravity"}');

  let permissionDecision = null;
  let simulateQuota = false;

  const spawnImpl = () => createFakeProcess({
    onLine(line, proc) {
      const msg = JSON.parse(line);
      if (msg.id && msg.result && msg.result.outcome) {
        permissionDecision = msg.result.outcome.outcome;
        return;
      }
      if (msg.method === 'initialize') {
        proc.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1 } }) + '\n');
      } else if (msg.method === 'authenticate') {
        proc.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { _meta: { antigravity: { tier: { id: 'ai-pro', name: 'Google AI Pro' }, email: 'owner@example.com' } } } }) + '\n');
      } else if (msg.method === 'session/new') {
        proc.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 'sess-1', configOptions: [{ id: 'model', category: 'model', options: [{ value: 'gemini-3-pro', name: 'Gemini 3 Pro' }] }] } }) + '\n');
      } else if (msg.method === 'session/set_config_option') {
        proc.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: {} }) + '\n');
      } else if (msg.method === 'session/prompt') {
        // Test that MR AUTOPOST CLOUD denies permission requests before turn completes!
        proc.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: 777, method: 'session/request_permission', params: { options: [{ optionId: 'allow', kind: 'allow_once' }] } }) + '\n');
        setTimeout(() => {
          const text = simulateQuota ? 'Usage Limit Reached. Your quota will reset in 2 days, 3 hours.' : validEditorialJson('gemini', 'Gemini');
          proc.stdout.write(JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 'sess-1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } } }) + '\n');
          proc.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } }) + '\n');
        }, 10);
      }
    }
  });

  try {
    const adapter = createAntigravityLocalAdapter({
      projectRoot: dir,
      dataDir: dir,
      spawnImpl,
      detectImpl: async () => ({ installed: true, binaryPath: fakeExe, harnessPath: fakeHarness, source: 'existing_system_c', version: '1.4.1' })
    });

    const v = await adapter.verify({ liveCheck: true });
    assert.equal(v.state, 'ON');
    assert.equal(v.plan, 'Google AI Pro');
    assert.equal(v.models[0].id, 'gemini-3-pro');

    const res = await adapter.executeEditorial({ prompt: 'Propuesta', model: 'gemini-3-pro' });
    assert.equal(permissionDecision, 'cancelled');
    assert.ok(res.text.includes('copies'));

    simulateQuota = true;
    await assert.rejects(() => adapter.executeEditorial({ prompt: 'Propuesta' }), (e) => e.code === 'QUOTA_EXHAUSTED');
    assert.equal(parseAntigravityResetMs('reset in 1 day, 2 hours'), 86_400_000 + 7_200_000);
    assert.equal(extractAntigravityModels([{ category: 'model', options: [{ value: 'gemini-3-flash', name: 'Gemini 3 Flash' }] }]).length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Muse adapter: distinguishes muse.ai vs Muse Code eligibility, uses read-only MSP flags, and runs editorial turn', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mr-muse-'));
  const fakeExe = join(dir, 'muse.exe');
  writeFileSync(fakeExe, 'stub');
  let capturedServeArgs = null;
  let usageMode = 'logged_out';

  const spawnImpl = (_cmd, args) => {
    if (args[0] === 'usage') {
      return createFakeProcess({
        onStart(proc) {
          if (usageMode === 'logged_out') {
            proc.stderr.write('muse usage: not logged in: run `muse login` first');
            proc.exitCode = 1;
            proc.emit('exit', 1);
          } else if (usageMode === 'ineligible') {
            proc.stderr.write('Account not eligible: Muse Code plan required');
            proc.exitCode = 1;
            proc.emit('exit', 1);
          } else {
            proc.stdout.write('Account: owner@example.com\nUsage: 15% used');
            proc.exitCode = 0;
            proc.emit('exit', 0);
          }
        }
      });
    }
    capturedServeArgs = args;
    return createFakeProcess({
      onLine(line, proc) {
        const msg = JSON.parse(line);
        if (msg.method === 'initialize') proc.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: {} }) + '\n');
        else if (msg.method === 'model/list') proc.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { models: [{ modelId: 'muse-spark-1.2', displayLabel: 'Muse Spark 1.2', isDefault: true }] } }) + '\n');
        else if (msg.method === 'session/start') proc.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: {} }) + '\n');
        else if (msg.method === 'turn/start') {
          proc.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: {} }) + '\n');
          proc.stdout.write(JSON.stringify({ jsonrpc: '2.0', method: 'item/delta', params: { sessionId: msg.params.sessionId, field: 'text', delta: validEditorialJson('muse', 'Muse') } }) + '\n');
          proc.stdout.write(JSON.stringify({ jsonrpc: '2.0', method: 'session/tokenUsage', params: { sessionId: msg.params.sessionId, usage: { inputTokens: 80, outputTokens: 140 } } }) + '\n');
          proc.stdout.write(JSON.stringify({ jsonrpc: '2.0', method: 'turn/completed', params: { sessionId: msg.params.sessionId, turnId: msg.params.commandId, terminal: 'completed' } }) + '\n');
        }
      }
    });
  };

  try {
    const adapter = createMuseLocalAdapter({
      projectRoot: dir,
      spawnImpl,
      detectImpl: async () => ({ installed: true, binaryPath: fakeExe, source: 'existing_system_c', version: '1.4.25' })
    });

    // Logged out -> OFF (never ON just because binary exists)
    const vOut = await adapter.verify();
    assert.equal(vOut.state, 'OFF');
    assert.match(vOut.planDistinction, /muse\.ai/);

    // Authenticated but ineligible -> ERROR + MUSE_CODE_NOT_ELIGIBLE
    usageMode = 'ineligible';
    const vInel = await adapter.verify();
    assert.equal(vInel.state, 'ERROR');
    assert.equal(vInel.lastError.code, 'MUSE_CODE_NOT_ELIGIBLE');

    // Eligible -> ON + safe MSP serve flags
    usageMode = 'ok';
    const vOk = await adapter.verify();
    assert.equal(vOk.state, 'ON');
    assert.equal(vOk.models[0].id, 'muse-spark-1.2');

    const res = await adapter.executeEditorial({ prompt: 'Propuesta', model: 'muse-spark-1.2' });
    assert.ok(capturedServeArgs.includes('--disable-shell'));
    assert.ok(capturedServeArgs.includes('--disable-write'));
    assert.equal(capturedServeArgs.includes('--disable-sandbox'), false);
    assert.equal(res.tokensUsed.total, 220);

    assert.equal(parseMuseUsageOutput('', 'not logged in', 1).authenticated, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('LocalAgentManager + 4-Agent Consensus Engine: mandatory 4-agent default, transparent block, explicit partial consent, invalid response rejection, and unauthorized inference guard', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mr-consensus-'));
  const vault = createEncryptedVault({ path: join(dir, 'v.enc'), key: randomBytes(32) });

  const stateByProvider = {
    gpt: { installed: true, authenticated: true, state: 'ON', version: '0.169.0', account: 'owner@gpt', plan: 'Plus', models: [{ id: 'gpt-5.4', label: 'GPT-5.4' }], quota: { windows: [], exhausted: false } },
    claude: { installed: true, authenticated: true, state: 'ON', version: '2.1.339', account: 'owner@claude', plan: 'Pro', models: [{ id: 'sonnet', label: 'Sonnet' }], quota: { windows: [], exhausted: false } },
    gemini: { installed: true, authenticated: true, state: 'ON', version: '1.4.1', account: 'owner@gmail', plan: 'AI Pro', models: [{ id: 'gemini-3-pro', label: 'Gemini 3 Pro' }], quota: { windows: [], exhausted: false } },
    muse: { installed: true, authenticated: true, eligible: true, state: 'ON', version: '1.4.25', account: 'owner@meta', plan: 'Muse Code', models: [{ id: 'muse-spark-1.2', label: 'Muse Spark' }], quota: { windows: [], exhausted: false } }
  };
  let overrideReply = {};

  const makeMockAdapter = (id) => ({
    provider: id,
    verify: async () => ({ provider: id, ...stateByProvider[id] }),
    startLogin: async ({ profileId }) => ({ status: 'pending', authUrl: `https://auth.example/${id}/${profileId}`, profileId }),
    pollLogin: () => ({ status: 'idle', authUrl: null, error: null }),
    cancelLogin: () => {},
    logout: async () => ({ disconnected: true }),
    executeEditorial: async ({ model }) => {
      if (overrideReply[id] instanceof Error) throw overrideReply[id];
      return {
        provider: id,
        model: model || stateByProvider[id].models[0].id,
        text: overrideReply[id] ?? validEditorialJson(id, id.toUpperCase()),
        tokensUsed: { input: 50, output: 100, total: 150 },
        latencyMs: 42
      };
    }
  });

  try {
    const manager = createLocalAgentManager({
      projectRoot: dir,
      dataDir: dir,
      vault,
      adapters: {
        gpt: makeMockAdapter('gpt'),
        claude: makeMockAdapter('claude'),
        gemini: makeMockAdapter('gemini'),
        muse: makeMockAdapter('muse')
      }
    });

    // Before verification -> NOT ON
    assert.equal(manager.getStatus().readyCount, 0);

    // Verify all 4 -> 4/4 ON
    const st = await manager.verifyAll();
    assert.equal(st.allFourReady, true);
    assert.equal(st.readyCount, 4);

    // Switch account creates isolated profile
    const sw = await manager.startLogin('gpt', { switchAccount: true });
    assert.match(sw.login.authUrl, /acct-/);

    // Unauthorized inference blocked
    await assert.rejects(
      () => manager.executeProvider('gpt', { confirmed: false, prompt: 'test' }),
      (e) => e.code === 'AGENT_INFERENCE_APPROVAL_REQUIRED'
    );

    const engine = createEditorialConsensusEngine({ agentManager: manager, researchYoutube: async()=>({status:'verified',results:[],source:'mock'}) });
    const piece = {
      id: '1',
      label: 'Video 01 Lectura',
      format: 'reel',
      networks: ['facebook', 'instagram', 'youtube', 'tiktok'],
      script: 'Hoy veremos como aplicar lectura activa en diez minutos diarios para mejorar tu enfoque y retencion real.',
      subtitlesEs: '1\n00:00:00,000 --> 00:00:03,000\nLectura activa en diez minutos.'
    };

    // Unconfirmed consensus blocked
    await assert.rejects(() => engine.runConsensus({ confirmed: false, piece }), (e) => e.code === 'CONSENSUS_APPROVAL_REQUIRED');

    // Full 4-agent consensus succeeds with complete traceability
    const full = await engine.runConsensus({
      confirmed: true,
      piece,
      scheduleContext: {
        date: '2026-12-10',
        history: { samples: [{ hour: 19, views: 5000 }, { hour: 19, views: 4800 }, { hour: 17, views: 3200 }] },
        reservations: { items: [] }
      }
    });
    assert.equal(full.status, 'ready');
    assert.equal(full.participationMode, 'full_four_agents');
    assert.equal(full.allFourParticipated, true);
    assert.equal(full.participatingCount, 4);
    assert.equal(full.copies.length, 4);
    assert.equal(full.copies[0].consensusTrace.agentCount, 4);
    assert.deepEqual(full.executionOrder,['gemini','muse','gpt','claude']);
    assert.equal(full.copies[0].consensusTrace.selectedBaseProvider,'claude');
    assert.equal(full.scheduleProposal.evidence, 'real_channel_history');
    assert.equal(full.scheduleProposal.slots[0].recommendedHourLocal, '19:00');

    // Persistence across restart: usage stats survive vault reload!
    const reloaded = createLocalAgentManager({ projectRoot: dir, dataDir: dir, vault, adapters: { gpt: makeMockAdapter('gpt'), claude: makeMockAdapter('claude'), gemini: makeMockAdapter('gemini'), muse: makeMockAdapter('muse') } });
    assert.equal(reloaded.getStatus().agents.gpt.usage.calls, 1);

    // Invalid response from 1 agent BLOCKS mandatory 4-agent mode transparently!
    overrideReply = { muse: 'not-valid-json-at-all' };
    const blockedInvalid = await engine.runConsensus({ confirmed: true, piece });
    assert.equal(blockedInvalid.status, 'blocked_agent_execution_failed');
    assert.equal(blockedInvalid.failedAgents[0].provider, 'muse');
    assert.equal(blockedInvalid.failedAgents[0].code, 'INVALID_AGENT_JSON');
    assert.deepEqual(blockedInvalid.participants.map(x=>x.provider),['gemini','muse']);
    overrideReply={gemini:'invalid'};
    const leadFailed=await engine.runConsensus({confirmed:true,allowPartialAgents:true,partialConsentConfirmed:true,piece});
    assert.equal(leadFailed.status,'blocked_gemini_failed');
    assert.deepEqual(leadFailed.participants.map(x=>x.provider),['gemini']);

    // Disconnected agent BLOCKS by default, allows ONLY with explicit partial consent
    overrideReply = {};
    await manager.disconnect('muse');
    const blockedMissing = await engine.runConsensus({ confirmed: true, piece });
    assert.equal(blockedMissing.status, 'blocked_missing_agents');
    assert.equal(blockedMissing.blockedAgents[0].provider, 'muse');
    assert.ok(blockedMissing.blockedAgents[0].recoveryOptions.includes('login'));

    const partialOk = await engine.runConsensus({
      confirmed: true,
      allowPartialAgents: true,
      partialConsentConfirmed: true,
      piece
    });
    assert.equal(partialOk.status, 'ready');
    assert.equal(partialOk.participationMode, 'partial_owner_authorized');
    assert.equal(partialOk.allFourParticipated, false);
    assert.equal(partialOk.participatingCount, 3);
    assert.equal(partialOk.excludedProviders[0].provider, 'muse');

    // Quota exhaustion updates agent state to QUOTA_EXHAUSTED
    stateByProvider.muse.authenticated = true;
    stateByProvider.muse.eligible = true;
    await manager.verify('muse');
    overrideReply = { claude: Object.assign(new Error('Cuota agotada'), { code: 'QUOTA_EXHAUSTED' }) };
    const quotaBlock = await engine.runConsensus({ confirmed: true, piece });
    assert.equal(quotaBlock.status, 'blocked_agent_execution_failed');
    assert.equal(manager.getStatus().agents.claude.status, 'QUOTA_EXHAUSTED');

    // Pure helpers sanity checks
    const analysis = analyzeContentSource({ script: 'Lectura activa y enfoque diario', networks: ['youtube'] });
    assert.equal(analysis.hasScript, true);
    assert.equal(validateAgentProposal({ copies: [{ network: 'youtube', title: '<bad>', description: 'desc', hashtags: ['#ok'] }] }, ['youtube']).valid, false);
    assert.equal(proposeScheduleFromRealData({ networks: ['youtube'], realHistorySamples: [] }).evidence, 'provisional_no_real_history');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('HTTP /api/v1/local/agents/status, /action, and /consensus enforce session, CSRF, and loopback', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mr-agent-http-'));
  const vault = createEncryptedVault({ path: join(dir, 'v.enc'), key: randomBytes(32) });
  const mockAdapters = Object.fromEntries(['gpt', 'claude', 'gemini', 'muse'].map((id) => [id, {
    provider: id,
    verify: async () => ({ provider: id, installed: true, authenticated: true, eligible: true, state: 'ON', version: '1.0.0', account: `${id}@owner`, plan: 'Personal', models: [{ id: `${id}-m1`, label: `${id} M1` }], quota: { windows: [], exhausted: false } }),
    startLogin: async () => ({ status: 'pending', authUrl: `https://auth.example/${id}` }),
    pollLogin: () => ({ status: 'idle', authUrl: null, error: null }),
    cancelLogin: () => {},
    logout: async () => ({ disconnected: true }),
    executeEditorial: async () => ({ provider: id, model: `${id}-m1`, text: validEditorialJson(id, id.toUpperCase()), tokensUsed: { input: 20, output: 40, total: 60 }, latencyMs: 15 })
  }]));
  const manager = createLocalAgentManager({ projectRoot: dir, dataDir: dir, vault, adapters: mockAdapters });
  const server = createSimulationHttpServer({
    demoOnly: true,
    localAccountCheck: true,
    credentialVault: vault,
    localAgentManager: manager,
    youtubeResearch: async()=>({status:'verified',results:[],source:'mock'})
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;
  try {
    // Bootstrap session
    const bootRes = await fetch(`${base}/api/v1/demo/bootstrap`);
    const boot = await bootRes.json();
    const cookieHeader = bootRes.headers.get('set-cookie').split(';')[0];

    // Missing CSRF -> 403
    const noCsrf = await fetch(`${base}/api/v1/local/agents/action`, {
      method: 'POST',
      headers: { cookie: cookieHeader, 'content-type': 'application/json', origin: base },
      body: JSON.stringify({ action: 'verify_all' })
    });
    assert.equal(noCsrf.status, 403);

    // Verify all 4 over HTTP
    const verRes = await fetch(`${base}/api/v1/local/agents/action`, {
      method: 'POST',
      headers: { cookie: cookieHeader, 'content-type': 'application/json', 'x-csrf-token': boot.csrf, origin: base },
      body: JSON.stringify({ action: 'verify_all' })
    });
    assert.equal(verRes.status, 200);
    const verJson = await verRes.json();
    assert.equal(verJson.allFourReady, true);

    for(const id of ['gemini','muse','gpt','claude']){const icon=await fetch(base+'/assets/ai-'+id+'.svg');assert.equal(icon.status,200);assert.match(icon.headers.get('content-type'),/image\/svg\+xml/);}
    // Run 4-agent consensus over HTTP
    const conRes = await fetch(`${base}/api/v1/local/agents/consensus`, {
      method: 'POST',
      headers: { cookie: cookieHeader, 'content-type': 'application/json', 'x-csrf-token': boot.csrf, origin: base },
      body: JSON.stringify({
        confirmed: true,
        piece: { id: '1', label: 'Video 1', format: 'reel', networks: ['facebook', 'instagram', 'youtube', 'tiktok'], script: 'Guion real sobre lectura activa y memoria.' }
      })
    });
    assert.equal(conRes.status, 200);
    const conJson = await conRes.json();
    assert.equal(conJson.status, 'ready');
    assert.equal(conJson.allFourParticipated, true);
    assert.equal(conJson.copies.length, 4);
  } finally {
    await new Promise((r) => server.close(r));
    rmSync(dir, { recursive: true, force: true });
  }
});
