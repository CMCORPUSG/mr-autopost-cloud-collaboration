#!/usr/bin/env node
// Clean Collaborator Copy Exporter & Deep Privacy/Secret Auditor — MR. AUTOPOST CLOUD
// Exports source code, tests, scripts, and safe examples to an independent directory without:
// - node_modules, .git history, .runtime, backups, real .env, DPAPI/vault files, owner logs, or personal media.
// Performs a full text + binary audit across every exported file and fails non-zero on ANY finding.

import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const EXCLUDED_DIRS = new Set([
  '.git',
  '.runtime',
  '.mr-autopost-run',
  '.mr-demo-run',
  '.chrome-smoke-profile',
  'node_modules',
  'backups',
  'backup',
  'logs',
  'tmp',
  '.tmp',
  '.vscode',
  '.idea',
  'dist',
  'coverage',
  'visual-check',
  'secrets',
  'uploads',
  'media',
  'temp',
  'expedientes'
]);

const EXCLUDED_FILES = new Set([
  '.git',
  '.env',
  '.env.local',
  '.env.production',
  'connections.enc',
  'connections.fallback.enc',
  'master.dpapi',
  'publishing-hmac.dpapi',
  'owner-approval.json',
  'owner-approval-auth.json',
  'owner-approval-session.json',
  'owner-recovery-code.txt',
  'editorial-state.enc'
]);

const EXCLUDED_EXTENSIONS = new Set([
  '.enc',
  '.dpapi',
  '.log',
  '.pem',
  '.key',
  '.pfx',
  '.p12',
  '.crt',
  '.cer',
  '.sqlite',
  '.db',
  '.mp4',
  '.mov',
  '.mkv',
  '.avi',
  '.mp3',
  '.wav',
  '.m4a',
  '.bak',
  '.old',
  '.orig',
  '.zip',
  '.tar',
  '.gz',
  '.7z',
  '.exe',
  '.dll',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.tmp'
]);

const ALLOWED_BINARY_PATHS = new Set([
  'web/assets/fonts/geist-variable.woff2'
]);

const TEXT_EXTENSIONS = new Set([
  '.js', '.mjs', '.cjs', '.ts', '.d.ts', '.json', '.html', '.css', '.svg',
  '.md', '.txt', '.ps1', '.bat', '.cmd', '.sh', '.yml', '.yaml', '.example', '.sql', '.py'
]);

const FORBIDDEN_PATTERNS = [
  { name: 'private_key_header', rx: /-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/ },
  { name: 'openai_key', rx: /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}\b/ },
  { name: 'google_api_key', rx: /\bAIza[0-9A-Za-z_-]{24,}\b/ },
  { name: 'google_oauth_client_id', rx: /[0-9]{6,}-[A-Za-z0-9_-]+\.apps\.googleusercontent\.com/ },
  { name: 'google_oauth_client_secret', rx: /\bGOCSPX-[A-Za-z0-9_-]{10,}\b/ },
  { name: 'github_token', rx: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/ },
  { name: 'google_oauth_token', rx: /\bya29\.[A-Za-z0-9._-]{20,}\b/ },
  { name: 'google_refresh_token', rx: /\b1\/\/[A-Za-z0-9._-]{20,}\b/ },
  { name: 'meta_token', rx: /\bEAA[A-Za-z0-9]{20,}\b/ },
  { name: 'jwt_token', rx: /\beyJ[A-Za-z0-9_-]{15,}\.eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}\b/ },
  { name: 'windows_user_path', rx: /[A-Za-z]:\\Users\\(?!\[|<|user\\|usuario\\|<user>|owner_private\\|owner\\)[A-Za-z0-9._-]{2,}/i }
];

const EMAIL_RE = /\b([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/g;
const SAFE_EMAIL_DOMAINS = new Set([
  'example.com',
  'example.invalid',
  'test.local',
  'placeholder.invalid',
  'users.noreply.github.com',
  'mr-autopost-cloud.local'
]);

function shouldExclude(relPath, isDirectory) {
  const norm = relPath.replace(/\\/g, '/');
  const base = norm.split('/').pop() || '';
  if (isDirectory) return EXCLUDED_DIRS.has(base);
  if (EXCLUDED_FILES.has(base)) return true;
  if (norm === 'docs/audits' || norm.startsWith('docs/audits/')) return true;
  if (!norm.includes('/') && /^(?:CORREGIR|RECUPERAR)_.*\.ps1$/i.test(base)) return true;
  if (base.startsWith('.env.') && base !== '.env.example') return true;
  if (norm.startsWith('tmp-') || norm.includes('/.runtime/')) return true;
  const ext = extname(base).toLowerCase();
  if (EXCLUDED_EXTENSIONS.has(ext)) return true;
  if (ext === '.srt' && !norm.startsWith('test/') && !norm.startsWith('web/tests/')) return true;
  return false;
}

function collectFiles(rootDir, curDir = rootDir, out = [], excluded = []) {
  for (const entry of readdirSync(curDir, { withFileTypes: true })) {
    const full = join(curDir, entry.name);
    const rel = relative(rootDir, full).replace(/\\/g, '/');
    if (shouldExclude(rel, entry.isDirectory())) {
      excluded.push(entry.isDirectory() ? `${rel}/` : rel);
      continue;
    }
    if (entry.isDirectory()) collectFiles(rootDir, full, out, excluded);
    else if (entry.isFile()) out.push({ full, rel });
  }
  return out;
}

function normalizeExtraPatterns(extraForbiddenPatterns = []) {
  if (!Array.isArray(extraForbiddenPatterns)) return [];
  return extraForbiddenPatterns
    .filter((item) => item && typeof item.pattern === 'string' && item.pattern.length > 0)
    .map((item, idx) => ({
      name: typeof item.name === 'string' && item.name.trim() ? item.name.trim() : `extra_pattern_${idx + 1}`,
      rx: new RegExp(item.pattern, typeof item.flags === 'string' ? item.flags : 'i')
    }));
}

export function auditExportDirectory(targetDir, { extraForbiddenPatterns = [] } = {}) {
  const root = resolve(targetDir);
  const findings = [];
  const files = collectFiles(root);
  const extraRules = normalizeExtraPatterns(extraForbiddenPatterns);

  for (const { full, rel } of files) {
    if (rel === '.mr-collaborator-isolated') continue;
    const ext = extname(rel).toLowerCase();
    const isExporterSelf = rel === 'scripts/export-collaborator-copy.mjs';

    if (ALLOWED_BINARY_PATHS.has(rel)) continue;

    if (!TEXT_EXTENSIONS.has(ext) && rel !== '.gitignore' && rel !== 'LICENSE') {
      findings.push({ file: rel, kind: 'unexpected_non_text_file', detail: `Unexpected file extension ${ext || '(none)'}` });
      continue;
    }

    const buf = readFileSync(full);
    if (buf.includes(0)) {
      findings.push({ file: rel, kind: 'binary_null_bytes', detail: 'File contains null bytes outside allowlisted binary assets' });
      continue;
    }

    const text = buf.toString('utf8');

    for (const pat of extraRules) {
      if (pat.rx.test(text)) {
        findings.push({ file: rel, kind: pat.name, detail: `Matched extra forbidden pattern ${pat.name}` });
      }
    }

    for (const m of text.matchAll(EMAIL_RE)) {
      const email = m[1].toLowerCase();
      const domain = email.split('@')[1] || '';
      if (!SAFE_EMAIL_DOMAINS.has(domain)) {
        findings.push({ file: rel, kind: 'real_email_leak', detail: `Email domain ${domain} is not in safe placeholder allowlist` });
      }
    }

    if (isExporterSelf) continue;

    for (const pat of FORBIDDEN_PATTERNS) {
      if (pat.rx.test(text)) {
        findings.push({ file: rel, kind: pat.name, detail: `Matched forbidden pattern ${pat.name}` });
      }
    }
  }

  return { ok: findings.length === 0, scannedFiles: files.length, findings };
}

export function exportCollaboratorCopy({ sourceDir, targetDir, extraForbiddenPatterns = [] } = {}) {
  const src = resolve(sourceDir);
  const dst = resolve(targetDir);
  if (src === dst || dst.startsWith(src + '\\') || dst.startsWith(src + '/')) {
    throw new Error('INVALID_TARGET: Target directory cannot be inside or equal to source directory.');
  }
  if (existsSync(join(dst, '.git'))) {
    throw new Error('REFUSING_OVERWRITE_GIT_REPO: Target contains an existing .git repository.');
  }

  if (existsSync(dst)) {
    rmSync(dst, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
  mkdirSync(dst, { recursive: true });

  const excludedFiles = [];
  const files = collectFiles(src, src, [], excludedFiles);
  for (const { full, rel } of files) {
    const outPath = join(dst, rel);
    mkdirSync(dirname(outPath), { recursive: true });
    cpSync(full, outPath, { force: true });
  }

  // Write isolation marker so clean collaborator installs store vaults and AI state strictly inside <target>/.runtime
  writeFileSync(
    join(dst, '.mr-collaborator-isolated'),
    JSON.stringify({ isolated: true, mode: 'collaborator-clean', app: 'MR. AUTOPOST CLOUD' }, null, 2) + '\n',
    'utf8'
  );

  const audit = auditExportDirectory(dst, { extraForbiddenPatterns });
  if (!audit.ok) {
    try { rmSync(dst, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch {}
    throw Object.assign(new Error(`COLLABORATOR_EXPORT_AUDIT_FAILED: ${audit.findings.length} finding(s)`), { audit });
  }
  const includedFiles = [...files.map((f) => f.rel), '.mr-collaborator-isolated'].sort();
  return {
    ok: true,
    sourceDir: src,
    targetDir: dst,
    copiedFiles: includedFiles.length,
    includedFiles,
    excludedFiles: excludedFiles.sort(),
    audit
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const idx = process.argv.indexOf('--target');
  const target = idx >= 0 ? process.argv[idx + 1] : null;
  const extraIdx = process.argv.indexOf('--extra-forbidden-file');
  const extraFile = extraIdx >= 0 ? process.argv[extraIdx + 1] : null;
  if (!target) {
    console.error('Usage: node scripts/export-collaborator-copy.mjs --target <destination-dir> [--extra-forbidden-file <jsonPath>]');
    process.exit(2);
  }
  let extraForbiddenPatterns = [];
  if (extraFile) {
    extraForbiddenPatterns = JSON.parse(readFileSync(resolve(extraFile), 'utf8'));
  }
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  try {
    const res = exportCollaboratorCopy({ sourceDir: repoRoot, targetDir: target, extraForbiddenPatterns });
    console.log(JSON.stringify(res, null, 2));
    process.exit(0);
  } catch (err) {
    console.error(err?.message || String(err));
    if (err?.audit?.findings) console.error(JSON.stringify(err.audit.findings, null, 2));
    process.exit(1);
  }
}
