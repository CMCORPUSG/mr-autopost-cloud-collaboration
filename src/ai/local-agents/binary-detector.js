// Official binary detection, reuse (including existing C: installations), integrity checks,
// and owner-authorized installation into <projectRoot>\.runtime\agents.
// NEVER reads/copies tokens or cookies from other apps; NEVER injects paid API keys.

import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync, chmodSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { ensureMuseWebRuntime, probeMuseWebRuntime } from './muse-web-adapter.js';

export const SUPPORTED_LOCAL_AGENTS = Object.freeze(['gpt', 'claude', 'gemini', 'muse']);

export function isIsolatedInstall(projectRoot = process.cwd(), env = process.env) {
  return Boolean(env?.MR_ISOLATED_MODE === '1' || existsSync(join(projectRoot, '.mr-collaborator-isolated')));
}
export const DEFAULT_DETECT_CACHE_TTL_MS = 5 * 60_000;
const binaryDetectCache = new Map();

export function clearBinaryDetectionCache(provider = null) {
  if (!provider) {
    binaryDetectCache.clear();
    return;
  }
  for (const key of binaryDetectCache.keys()) {
    if (key.startsWith(`${provider}|`)) binaryDetectCache.delete(key);
  }
}

const WINDOWS = process.platform === 'win32';
const PLATFORM_KEY = `${process.platform}-${process.arch}`;

const CODEX_TARGETS = Object.freeze({
  'win32-x64': 'x86_64-pc-windows-msvc',
  'win32-arm64': 'aarch64-pc-windows-msvc',
  'darwin-x64': 'x86_64-apple-darwin',
  'darwin-arm64': 'aarch64-apple-darwin',
  'linux-x64': 'x86_64-unknown-linux-musl',
  'linux-arm64': 'aarch64-unknown-linux-musl'
});

// Official Google Antigravity ACP release artifacts with pinned SHA-256 verification.
export const ANTIGRAVITY_OFFICIAL_RELEASES = Object.freeze({
  version: '1.4.1',
  baseUrl: 'https://dl.google.com/agy-extensions/releases/',
  artifacts: Object.freeze({
    'win32-x64': { path: 'windows/agy-acp-server-1.4.1-windows-x86_64.zip', sha256: '5f5b7d0328df17c128b2be338d4567b0d24e56ace8196e88794fec37d1372554' },
    'win32-arm64': { path: 'windows/agy-acp-server-1.4.1-windows-arm64.zip', sha256: '24c52bbc12aae20f55eb53d373669412d95a9c44fd59be4ea4e355918b91fbf7' },
    'darwin-arm64': { path: 'macos/agy-acp-server-1.4.1-darwin-arm64.zip', sha256: 'f9bdd68291ae78c38d2141e63bc86b84e6cc7b9f60f71652c68435a7943deb17' },
    'darwin-x64': { path: 'macos/agy-acp-server-1.4.1-darwin-x86_64.zip', sha256: '27e31f096874704f14167b07ef9e84cc77134615ee41d024f7b1c957add85307' },
    'linux-x64': { path: 'linux/agy-acp-server-1.4.1-linux-x86_64.zip', sha256: '2e37012ceb2a5c7fc309b6e6596234fb637ee3c62a5199f65d4cbe777871384' },
    'linux-arm64': { path: 'linux/agy-acp-server-1.4.1-linux-arm64.zip', sha256: '609336a1c97545487e3ddd55dbd153dc0f40f4e6534486cc1c5f4c0ebb85c2da' }
  })
});

export const AGENT_OFFICIAL_METADATA = Object.freeze({
  gpt: Object.freeze({
    id: 'gpt',
    displayName: 'GPT',
    engineName: 'OpenAI Codex (App Server JSON-RPC)',
    protocol: 'codex-app-server-jsonrpc',
    installSource: 'npm:@openai/codex (oficial)',
    docsUrl: 'https://developers.openai.com/codex',
    accountUrl: 'https://chatgpt.com/#settings/Usage'
  }),
  claude: Object.freeze({
    id: 'claude',
    displayName: 'Claude',
    engineName: 'Claude Code / Agent SDK',
    protocol: 'claude-code-cli-json',
    installSource: 'npm:@anthropic-ai/claude-code (oficial)',
    docsUrl: 'https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan',
    accountUrl: 'https://claude.ai/settings/usage'
  }),
  gemini: Object.freeze({
    id: 'gemini',
    displayName: 'Gemini',
    engineName: 'Google Antigravity (ACP)',
    protocol: 'antigravity-acp-jsonrpc',
    installSource: 'https://dl.google.com/agy-extensions/releases/ (oficial SHA-256)',
    docsUrl: 'https://antigravity.google/docs/cli/install/',
    accountUrl: 'https://antigravity.google/'
  }),
  muse: Object.freeze({
    id: 'muse',
    displayName: 'Muse AI Web',
    engineName: 'Muse AI Web (Modo Asistido Autorizado · muse.ai)',
    protocol: 'muse-web-assisted-v1',
    installSource: 'local:.runtime/agents/muse-web (cero costo, reutiliza Chrome/Edge)',
    portalUrl: 'https://muse.ai/',
    termsUrl: 'https://muse.ai/terms',
    docsUrl: 'https://platform.muse.ai/docs',
    authDocsUrl: 'https://muse.ai/terms',
    accountUrl: 'https://muse.ai/'
  })
});

// Strip ALL paid API keys and third-party overrides so local agents strictly use official personal subscriptions.
const STRIPPED_ENV_REGEX = /^(OPENAI_API_KEY|OPENAI_BASE_URL|OPENAI_ORG_ID|OPENAI_PROJECT|CODEX_API_KEY|CODEX_ACCESS_TOKEN|CODEX_HOME|OPENAI_IDENTITY_TOKEN_FILE|OPENAI_FEDERATION_RULE_ID|ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN|CLAUDE_CODE_OAUTH_TOKEN|ANTHROPIC_BASE_URL|CLAUDE_CONFIG_DIR|CLAUDE_SECURESTORAGE_CONFIG_DIR|CLAUDE_CODE_USE_BEDROCK|CLAUDE_CODE_USE_VERTEX|CLAUDE_CODE_USE_FOUNDRY|GEMINI_API_KEY|GEMINI_HOME|GOOGLE_API_KEY|GOOGLE_APPLICATION_CREDENTIALS|GOOGLE_CLOUD_.*|GOOGLE_GENAI_USE_VERTEXAI|GCLOUD_PROJECT|CLOUDSDK_CORE_PROJECT|AGY_ACP_.*|ANTIGRAVITY_HARNESS_PATH|META_API_KEY|META_ACCESS_TOKEN|MUSE_TOKEN|MUSE_API_KEY|CLOUDFLARE_API_TOKEN|TUNNEL_TOKEN|ZERNIO_API_KEY|YOUTUBE_ACCESS_TOKEN|ELECTRON_RUN_AS_NODE)$/i;

export function buildZeroCostEnv(baseEnv = process.env, extra = {}) {
  const clean = {};
  for (const [key, val] of Object.entries(baseEnv ?? {})) {
    if (val === undefined) continue;
    if (STRIPPED_ENV_REGEX.test(key)) continue;
    clean[key] = val;
  }
  return { ...clean, ...extra };
}

export function createIsolatedEditorialWorkdir(baseTmp = tmpdir()) {
  const root = join(baseTmp, 'mr-autopost-editorial-sandbox');
  mkdirSync(root, { recursive: true, mode: 0o700 });
  return root;
}

function defaultRuntimeRoot(projectRoot) {
  return join(projectRoot, '.runtime', 'agents');
}

function searchPathEntries(env = process.env) {
  return String(env.PATH ?? env.Path ?? '')
    .split(delimiter)
    .map((p) => p.trim().replace(/^"(.*)"$/, '$1'))
    .filter(Boolean);
}

function firstExisting(candidates) {
  for (const c of candidates) {
    if (c?.path && existsSync(c.path)) return c;
  }
  return null;
}

function findCodexBinary({ projectRoot, env = process.env }) {
  const target = CODEX_TARGETS[PLATFORM_KEY];
  const exeName = WINDOWS ? 'codex.exe' : 'codex';
  const runtimeDir = join(defaultRuntimeRoot(projectRoot), 'codex');
  const appData = env.APPDATA || join(homedir(), 'AppData', 'Roaming');
  const localAppData = env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local');

  const candidates = [];
  if (env.MR_AGENT_CODEX_BIN) candidates.push({ path: env.MR_AGENT_CODEX_BIN, source: 'env_override' });
  if (target) {
    // 1. Project runtime on D:
    for (const sub of ['bin', 'codex']) {
      candidates.push({
        path: join(runtimeDir, 'node_modules', '@openai', `codex-${PLATFORM_KEY}`, 'vendor', target, sub, exeName),
        source: 'project_runtime'
      });
      candidates.push({
        path: join(runtimeDir, 'node_modules', '@openai', 'codex', 'node_modules', '@openai', `codex-${PLATFORM_KEY}`, 'vendor', target, sub, exeName),
        source: 'project_runtime'
      });
      // 2. Existing global npm installation (e.g. %APPDATA%\npm)
      candidates.push({
        path: join(appData, 'npm', 'node_modules', '@openai', 'codex', 'node_modules', '@openai', `codex-${PLATFORM_KEY}`, 'vendor', target, sub, exeName),
        source: 'existing_system_c'
      });
      candidates.push({
        path: join(appData, 'npm', 'node_modules', '@openai', `codex-${PLATFORM_KEY}`, 'vendor', target, sub, exeName),
        source: 'existing_system_c'
      });
    }
  }
  candidates.push({ path: join(runtimeDir, 'node_modules', '.bin', WINDOWS ? 'codex.cmd' : 'codex'), source: 'project_runtime' });
  candidates.push({ path: join(appData, 'npm', WINDOWS ? 'codex.cmd' : 'codex'), source: 'existing_system_c' });
  candidates.push({ path: join(localAppData, 'Programs', 'codex', exeName), source: 'existing_system_c' });
  for (const dir of searchPathEntries(env)) {
    candidates.push({ path: join(dir, exeName), source: 'system_path' });
    if (WINDOWS) candidates.push({ path: join(dir, 'codex.cmd'), source: 'system_path' });
  }
  return firstExisting(candidates);
}

function findClaudeBinary({ projectRoot, env = process.env }) {
  const exeName = WINDOWS ? 'claude.exe' : 'claude';
  const runtimeDir = join(defaultRuntimeRoot(projectRoot), 'claude');
  const home = env.USERPROFILE || homedir();
  const appData = env.APPDATA || join(home, 'AppData', 'Roaming');

  const candidates = [];
  if (env.MR_AGENT_CLAUDE_BIN) candidates.push({ path: env.MR_AGENT_CLAUDE_BIN, source: 'env_override' });
  candidates.push({ path: join(home, '.local', 'bin', exeName), source: 'existing_system_c' });
  candidates.push({ path: join(runtimeDir, 'node_modules', '.bin', WINDOWS ? 'claude.cmd' : 'claude'), source: 'project_runtime' });
  candidates.push({ path: join(runtimeDir, 'node_modules', '@anthropic-ai', `claude-agent-sdk-${PLATFORM_KEY}`, exeName), source: 'project_runtime' });
  candidates.push({ path: join(appData, 'npm', WINDOWS ? 'claude.cmd' : 'claude'), source: 'existing_system_c' });
  for (const dir of searchPathEntries(env)) {
    candidates.push({ path: join(dir, exeName), source: 'system_path' });
    if (WINDOWS) candidates.push({ path: join(dir, 'claude.cmd'), source: 'system_path' });
  }
  return firstExisting(candidates);
}

function findAntigravityBinary({ projectRoot, env = process.env }) {
  const exeName = WINDOWS ? 'agy_acp_server.exe' : 'agy_acp_server.par';
  const harnessName = WINDOWS ? 'localharness_external.exe' : 'localharness_external';
  const runtimeDir = join(defaultRuntimeRoot(projectRoot), 'antigravity', ANTIGRAVITY_OFFICIAL_RELEASES.version);
  const home = env.USERPROFILE || homedir();
  const appData = env.APPDATA || join(home, 'AppData', 'Roaming');
  const localAppData = env.LOCALAPPDATA || join(home, 'AppData', 'Local');

  const dirs = [];
  if (env.MR_AGENT_ANTIGRAVITY_BIN) {
    const p = env.MR_AGENT_ANTIGRAVITY_BIN;
    if (existsSync(p)) return { path: p, harnessPath: join(dirname(p), harnessName), source: 'env_override' };
  }
  dirs.push({ dir: runtimeDir, source: 'project_runtime' });
  // Reuse existing Antigravity ACP binary already installed on C: (NEVER copies credentials/sessions!)
  dirs.push({ dir: join(localAppData, 'Programs', 'Antigravity', 'resources', 'acp'), source: 'existing_system_c' });
  dirs.push({ dir: join(localAppData, 'Antigravity', 'acp'), source: 'existing_system_c' });
  const slothAgyBase = join(appData, 'sloth', 'piezas', 'agentes', 'antigravity');
  if (existsSync(slothAgyBase)) {
    try {
      for (const ver of readdirSync(slothAgyBase).sort().reverse()) {
        dirs.push({ dir: join(slothAgyBase, ver), source: 'existing_system_c', detectedVersion: ver });
      }
    } catch {}
  }

  for (const entry of dirs) {
    const bin = join(entry.dir, exeName);
    const harness = join(entry.dir, harnessName);
    if (existsSync(bin) && existsSync(harness)) {
      return { path: bin, harnessPath: harness, source: entry.source, detectedVersion: entry.detectedVersion ?? ANTIGRAVITY_OFFICIAL_RELEASES.version };
    }
  }
  return null;
}

function scanMuseDir(dir, source) {
  if (!existsSync(dir)) return null;
  try {
    const bins = readdirSync(dir)
      .filter((f) => /^muse-bin-[\d.]+-R[\d.]+(\.exe)?$/i.test(f))
      .sort();
    if (bins.length) return { path: join(dir, bins[bins.length - 1]), source };
  } catch {}
  const launcher = join(dir, WINDOWS ? 'muse.cmd' : 'muse');
  if (existsSync(launcher)) return { path: launcher, source };
  const direct = join(dir, WINDOWS ? 'muse.exe' : 'muse');
  if (existsSync(direct)) return { path: direct, source };
  return null;
}

function findMuseBinary({ projectRoot, env = process.env }) {
  const runtimeDir = join(defaultRuntimeRoot(projectRoot), 'muse');
  const home = env.USERPROFILE || homedir();
  const appData = env.APPDATA || join(home, 'AppData', 'Roaming');
  const localAppData = env.LOCALAPPDATA || join(home, 'AppData', 'Local');

  if (env.MR_AGENT_MUSE_BIN && existsSync(env.MR_AGENT_MUSE_BIN)) {
    return { path: env.MR_AGENT_MUSE_BIN, source: 'env_override' };
  }
  const locations = [
    [join(runtimeDir, 'muse'), 'project_runtime'],
    [runtimeDir, 'project_runtime'],
    [join(localAppData, 'muse'), 'existing_system_c'],
    [join(home, '.local', 'bin'), 'existing_system_c'],
    [join(appData, 'sloth', 'piezas', 'agentes', 'muse', 'muse'), 'existing_system_c'],
    ...searchPathEntries(env).map((d) => [d, 'system_path'])
  ];
  for (const [dir, source] of locations) {
    const hit = scanMuseDir(dir, source);
    if (hit) return hit;
  }
  return null;
}

export function probeBinaryVersion(exePath, { timeoutMs = 10_000, execFileImpl = execFile } = {}) {
  return new Promise((resolvePromise) => {
    if (!exePath) { resolvePromise(null); return; }
    // Antigravity ACP server is a PyInstaller stdio server without --version; infer from path or manifest.
    if (/agy_acp_server/i.test(exePath)) {
      const m = /(\d+\.\d+\.\d+)/.exec(exePath);
      resolvePromise(m ? m[1] : ANTIGRAVITY_OFFICIAL_RELEASES.version);
      return;
    }
    try {
      const isCmd = WINDOWS && /\.(cmd|bat)$/i.test(exePath);
      const bin = isCmd ? (process.env.ComSpec || 'cmd.exe') : exePath;
      const args = isCmd ? ['/d', '/s', '/c', `"${exePath}" --version`] : ['--version'];
      execFileImpl(bin, args, {
        timeout: timeoutMs,
        windowsHide: true,
        env: buildZeroCostEnv(process.env, { MUSE_NO_AUTO_UPDATE: '1' })
      }, (_err, stdout, stderr) => {
        const text = `${stdout ?? ''}\n${stderr ?? ''}`;
        const m = /(\d+\.\d+\.\d+(?:-[A-Za-z0-9.]+)?)/.exec(text);
        resolvePromise(m ? m[1] : null);
      });
    } catch {
      resolvePromise(null);
    }
  });
}

export async function detectLocalAgent(provider, { projectRoot = process.cwd(), env = process.env, execFileImpl = execFile, forceRefresh = false } = {}) {
  const cacheKey = `${provider}|${resolve(projectRoot || process.cwd())}|${env?.MR_AGENT_CODEX_BIN || ''}|${env?.MR_AGENT_CLAUDE_BIN || ''}|${env?.MR_AGENT_GEMINI_BIN || ''}`;
  if (!forceRefresh && execFileImpl === execFile) {
    const cached = binaryDetectCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now() && existsSync(cached.result.binaryPath || '')) {
      return { ...cached.result, cached: true };
    }
  }
  if (provider === 'muse') {
    const rt = probeMuseWebRuntime({ projectRoot, env });
    if (!rt.installed) {
      return {
        provider: 'muse',
        installed: false,
        binaryPath: null,
        harnessPath: null,
        browserPath: rt.browser?.path ?? null,
        browserName: rt.browser?.name ?? null,
        runtimeDir: rt.runtimeDir,
        source: null,
        version: null,
        reusedExisting: false,
        meta: AGENT_OFFICIAL_METADATA.muse
      };
    }
    const museRes = {
      provider: 'muse',
      installed: true,
      binaryPath: rt.launcherPath,
      harnessPath: null,
      browserPath: rt.browser?.path ?? null,
      browserName: rt.browser?.name ?? null,
      runtimeDir: rt.runtimeDir,
      source: 'project_runtime',
      version: rt.version,
      reusedExisting: Boolean(rt.browser),
      meta: AGENT_OFFICIAL_METADATA.muse
    };
    if (execFileImpl === execFile) {
      binaryDetectCache.set(cacheKey, { expiresAt: Date.now() + DEFAULT_DETECT_CACHE_TTL_MS, result: museRes });
    }
    return museRes;
  }
  let found = null;
  if (provider === 'gpt') found = findCodexBinary({ projectRoot, env });
  else if (provider === 'claude') found = findClaudeBinary({ projectRoot, env });
  else if (provider === 'gemini') found = findAntigravityBinary({ projectRoot, env });
  else throw Object.assign(new Error(`Unsupported agent provider: ${provider}`), { code: 'AGENT_PROVIDER_UNKNOWN', status: 400 });

  if (!found) {
    return {
      provider,
      installed: false,
      binaryPath: null,
      harnessPath: null,
      source: null,
      version: null,
      reusedExisting: false,
      meta: AGENT_OFFICIAL_METADATA[provider]
    };
  }
  const version = found.detectedVersion ?? await probeBinaryVersion(found.path, { execFileImpl });
  const detectedRes = {
    provider,
    installed: true,
    binaryPath: found.path,
    harnessPath: found.harnessPath ?? null,
    source: found.source,
    version: version ?? 'detectada',
    reusedExisting: found.source === 'existing_system_c' || found.source === 'system_path',
    meta: AGENT_OFFICIAL_METADATA[provider]
  };
  if (execFileImpl === execFile) {
    binaryDetectCache.set(cacheKey, { expiresAt: Date.now() + DEFAULT_DETECT_CACHE_TTL_MS, result: detectedRes });
  }
  return detectedRes;
}

export async function detectAllLocalAgents(opts = {}) {
  const entries = await Promise.all(SUPPORTED_LOCAL_AGENTS.map((p) => detectLocalAgent(p, opts)));
  return Object.fromEntries(entries.map((e) => [e.provider, e]));
}

function runShellCommand(command, args, { cwd, env, timeoutMs = 10 * 60_000, spawnImpl = spawn } = {}) {
  return new Promise((resolvePromise, reject) => {
    const useShell = WINDOWS && /\.(cmd|bat)$/i.test(command);
    const proc = spawnImpl(command, args, { cwd, env, windowsHide: true, shell: useShell, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    const timer = setTimeout(() => {
      try { proc.kill(); } catch {}
      reject(Object.assign(new Error('Installer timed out'), { code: 'AGENT_INSTALL_TIMEOUT' }));
    }, timeoutMs);
    timer.unref?.();
    proc.stdout?.on('data', (d) => { out = (out + d).slice(-4000); });
    proc.stderr?.on('data', (d) => { err = (err + d).slice(-4000); });
    proc.on('error', (e) => { clearTimeout(timer); reject(e); });
    proc.on('exit', (code) => {
      clearTimeout(timer);
      if (code === 0) resolvePromise({ stdout: out, stderr: err });
      else reject(Object.assign(new Error(`Installer exited with code ${code}: ${err.slice(-300)}`), { code: 'AGENT_INSTALL_FAILED', exitCode: code }));
    });
  });
}

// Installs a missing official agent into <projectRoot>\.runtime\agents ONLY when confirmed === true.
export async function installLocalAgent(provider, {
  confirmed = false,
  projectRoot = process.cwd(),
  env = process.env,
  fetchImpl = globalThis.fetch,
  spawnImpl = spawn,
  execFileImpl = execFile
} = {}) {
  if (confirmed !== true) {
    throw Object.assign(new Error('Se requiere autorización explícita del propietario para instalar el agente.'), {
      code: 'AGENT_INSTALL_APPROVAL_REQUIRED',
      status: 400
    });
  }
  const existing = await detectLocalAgent(provider, { projectRoot, env, execFileImpl });
  if (existing.installed) {
    return { ...existing, action: 'reused_existing' };
  }

  const runtimeRoot = defaultRuntimeRoot(projectRoot);
  mkdirSync(runtimeRoot, { recursive: true });
  const cleanEnv = buildZeroCostEnv(env, { MUSE_NO_AUTO_UPDATE: '1' });

  if (provider === 'gpt') {
    const dir = join(runtimeRoot, 'codex');
    mkdirSync(dir, { recursive: true });
    await runShellCommand(WINDOWS ? 'npm.cmd' : 'npm', ['install', '--prefix', dir, '--no-audit', '--no-fund', '@openai/codex'], { cwd: dir, env: cleanEnv, spawnImpl });
  } else if (provider === 'claude') {
    const dir = join(runtimeRoot, 'claude');
    mkdirSync(dir, { recursive: true });
    await runShellCommand(WINDOWS ? 'npm.cmd' : 'npm', ['install', '--prefix', dir, '--no-audit', '--no-fund', '@anthropic-ai/claude-code'], { cwd: dir, env: cleanEnv, spawnImpl });
  } else if (provider === 'gemini') {
    const artifact = ANTIGRAVITY_OFFICIAL_RELEASES.artifacts[PLATFORM_KEY];
    if (!artifact) throw Object.assign(new Error(`Antigravity ACP no tiene binario oficial para ${PLATFORM_KEY}`), { code: 'AGENT_PLATFORM_UNSUPPORTED', status: 400 });
    const dir = join(runtimeRoot, 'antigravity', ANTIGRAVITY_OFFICIAL_RELEASES.version);
    mkdirSync(dir, { recursive: true });
    const url = `${ANTIGRAVITY_OFFICIAL_RELEASES.baseUrl}${artifact.path}`;
    const res = await fetchImpl(url, { redirect: 'follow', signal: AbortSignal.timeout(10 * 60_000) });
    if (!res.ok) throw Object.assign(new Error(`Google devolvió HTTP ${res.status} al descargar Antigravity ACP.`), { code: 'AGENT_DOWNLOAD_FAILED', status: 502 });
    const zipBytes = Buffer.from(await res.arrayBuffer());
    const actualHash = createHash('sha256').update(zipBytes).digest('hex');
    if (actualHash !== artifact.sha256) {
      throw Object.assign(new Error('Verificación SHA-256 fallida para el paquete oficial de Google Antigravity ACP.'), { code: 'AGENT_INTEGRITY_FAILED', status: 502 });
    }
    const zipFile = join(dir, 'agy-acp.zip');
    writeFileSync(zipFile, zipBytes);
    try {
      if (WINDOWS) {
        const tarExe = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
        await runShellCommand(tarExe, ['-xf', zipFile, '-C', dir], { cwd: dir, env: cleanEnv, spawnImpl });
      } else {
        await runShellCommand(process.platform === 'linux' ? 'unzip' : 'tar', process.platform === 'linux' ? ['-o', '-q', zipFile, '-d', dir] : ['-xf', zipFile, '-C', dir], { cwd: dir, env: cleanEnv, spawnImpl });
        for (const f of readdirSync(dir)) {
          try { chmodSync(join(dir, f), 0o755); } catch {}
        }
      }
    } finally {
      rmSync(zipFile, { force: true });
    }
  } else if (provider === 'muse') {
    // Initialize authorized local Muse AI Web runtime inside <projectRoot>\.runtime\agents\muse-web
    // Reuses existing Node.js and system Chrome/Edge without downloading third-party scrapers or activating billing.
    ensureMuseWebRuntime({ projectRoot, env: cleanEnv });
  } else {
    throw Object.assign(new Error(`Unsupported agent provider: ${provider}`), { code: 'AGENT_PROVIDER_UNKNOWN', status: 400 });
  }

  clearBinaryDetectionCache(provider);
  const verified = await detectLocalAgent(provider, { projectRoot, env, execFileImpl, forceRefresh: true });
  if (!verified.installed) {
    throw Object.assign(new Error(`La instalación de ${provider} terminó pero el ejecutable no se verificó.`), { code: 'AGENT_INSTALL_VERIFY_FAILED', status: 500 });
  }
  return { ...verified, action: 'installed_official' };
}

function compareSemver(a, b) {
  const pa = String(a ?? '').replace(/^v/i, '').split('-')[0].split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b ?? '').replace(/^v/i, '').split('-')[0].split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  }
  return 0;
}

export async function checkOfficialAgentUpdate(provider, {
  currentVersion = null,
  fetchImpl = globalThis.fetch
} = {}) {
  try {
    if (provider === 'gpt' || provider === 'claude') {
      const pkg = provider === 'gpt' ? '@openai/codex' : '@anthropic-ai/claude-code';
      const res = await fetchImpl(`https://registry.npmjs.org/${encodeURIComponent(pkg)}/latest`, {
        redirect: 'error',
        signal: AbortSignal.timeout(10_000)
      });
      if (!res.ok) return { latestVersion: null, updateAvailable: false, checkedAt: new Date().toISOString() };
      const data = await res.json();
      const latest = typeof data?.version === 'string' ? data.version : null;
      return {
        latestVersion: latest,
        updateAvailable: Boolean(latest && currentVersion && compareSemver(latest, currentVersion) > 0),
        checkedAt: new Date().toISOString()
      };
    }
    if (provider === 'gemini') {
      const pinned = ANTIGRAVITY_OFFICIAL_RELEASES.version;
      return {
        latestVersion: pinned,
        updateAvailable: Boolean(currentVersion && compareSemver(pinned, currentVersion) > 0),
        checkedAt: new Date().toISOString()
      };
    }
    return { latestVersion: currentVersion, updateAvailable: false, checkedAt: new Date().toISOString() };
  } catch {
    return { latestVersion: null, updateAvailable: false, checkedAt: new Date().toISOString() };
  }
}
