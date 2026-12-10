// Local operator vault: hardened atomic encrypted credential storage with
// cross-process locking, fsync durability, pre-commit cryptographic verification,
// versioned verified encrypted backups, automatic recovery without hiding incidents,
// differentiated non-secret diagnostics, and reversible credential/metadata separation.

import {
  readFileSync,
  openSync,
  writeSync,
  fsyncSync,
  closeSync,
  renameSync,
  unlinkSync,
  mkdirSync,
  statSync,
  readdirSync,
  existsSync,
  copyFileSync
} from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { encryptCredential, decryptCredential } from '../core/auth.js';

const CREDENTIAL_CONTEXT = Object.freeze({ channelId: 'mr-local-operator', accountId: 'vault-v1' });
const METADATA_CONTEXT = Object.freeze({ channelId: 'mr-local-operator', accountId: 'vault-meta-v1' });

// Bound the serialized encrypted envelope consistently on both read and write.
export const MAX_VAULT_BYTES = 64 * 1024 * 1024;
export const MIN_VAULT_BACKUPS = 10;
export const DEFAULT_VAULT_MAX_BACKUPS = 15;
const DEFAULT_LOCK_TIMEOUT_MS = 5_000;
const DEFAULT_LOCK_STALE_MS = 15_000;
const RENAME_MAX_RETRIES = 6;

// High-churn operational/editorial metadata keys eligible for isolated sibling encrypted storage
// so primary DPAPI credential file (`connections.enc`) is rarely rewritten and protected from bloat.
export const METADATA_VAULT_KEYS = Object.freeze([
  'local-agents:editorial-batch:v1',
  'local-agents:collective-memory:v1',
  'hybrid:ledger:v1',
  'ai-budget',
  'monitor:config',
  'local-agents:muse-claims:v1',
  'local-agents:brain-analysis:v1'
]);

const METADATA_KEY_SET = new Set(METADATA_VAULT_KEYS);

const SLEEP_ARRAY = new Int32Array(new SharedArrayBuffer(4));

function sleepSync(ms) {
  const wait = Math.max(1, Math.min(500, Math.floor(ms)));
  Atomics.wait(SLEEP_ARRAY, 0, 0, wait);
}

function sha256Hex(str) {
  return createHash('sha256').update(str, 'utf8').digest('hex');
}

function fail(code, message = null, extra = {}) {
  return Object.assign(new Error(message || code), { code, status: 400, ...extra });
}

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  if (pid === process.pid) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

function safeTimestampTag() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

function resolveMaxBackups(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return DEFAULT_VAULT_MAX_BACKUPS;
  return Math.max(MIN_VAULT_BACKUPS, Math.min(200, Math.floor(parsed)));
}

function writeFileDurableAtomicTemp(tempPath, contentUtf8) {
  const buf = Buffer.from(contentUtf8, 'utf8');
  const fd = openSync(tempPath, 'wx', 0o600);
  try {
    let offset = 0;
    while (offset < buf.length) {
      const written = writeSync(fd, buf, offset, buf.length - offset);
      if (written <= 0) throw new Error('SHORT_WRITE');
      offset += written;
    }
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function renameWithWindowsRetry(src, dest) {
  let lastErr = null;
  for (let attempt = 0; attempt <= RENAME_MAX_RETRIES; attempt++) {
    try {
      renameSync(src, dest);
      return;
    } catch (err) {
      lastErr = err;
      const retryable = err?.code === 'EPERM' || err?.code === 'EBUSY' || err?.code === 'EACCES';
      if (!retryable || attempt === RENAME_MAX_RETRIES) {
        throw err;
      }
      sleepSync(20 * (attempt + 1));
    }
  }
  throw lastErr;
}

function isValidBase64Field(val) {
  return typeof val === 'string' && val.length > 0 && /^[A-Za-z0-9+/=]+$/.test(val);
}

function isAllZeroBuffer(buf) {
  if (!buf || buf.length === 0) return true;
  for (let i = 0; i < buf.length; i++) {
    if (buf[i] !== 0) return false;
  }
  return true;
}

/**
 * Cryptographically and structurally inspects a single encrypted vault file without mutating disk.
 * Never returns or logs secrets in error diagnostics.
 */
export function inspectEncryptedFile(filePath, key, context = CREDENTIAL_CONTEXT) {
  const target = resolve(filePath);
  let stats;
  try {
    stats = statSync(target);
  } catch (err) {
    if (err?.code === 'ENOENT') {
      return { ok: false, exists: false, reason: 'VAULT_NOT_FOUND', bytes: 0, message: 'Archivo de bóveda no encontrado.' };
    }
    if (err?.code === 'EACCES' || err?.code === 'EPERM') {
      return { ok: false, exists: true, reason: 'VAULT_PERMISSION_DENIED', bytes: 0, message: 'Permisos insuficientes para acceder a la bóveda.' };
    }
    return { ok: false, exists: false, reason: 'VAULT_IO_ERROR', bytes: 0, message: `Error de E/S al inspeccionar la bóveda (${err?.code || 'IO'}).` };
  }

  if (stats.size > MAX_VAULT_BYTES) {
    return {
      ok: false,
      exists: true,
      reason: 'VAULT_SIZE_LIMIT_EXCEEDED',
      bytes: stats.size,
      message: `La bóveda excede el límite permitido de ${MAX_VAULT_BYTES} bytes (${stats.size} bytes).`
    };
  }

  let raw;
  try {
    raw = readFileSync(target);
  } catch (err) {
    if (err?.code === 'EACCES' || err?.code === 'EPERM') {
      return { ok: false, exists: true, reason: 'VAULT_PERMISSION_DENIED', bytes: stats.size, message: 'Permisos insuficientes para leer la bóveda.' };
    }
    return { ok: false, exists: true, reason: 'VAULT_IO_ERROR', bytes: stats.size, message: `Error leyendo la bóveda (${err?.code || 'IO'}).` };
  }

  if (raw.length > MAX_VAULT_BYTES) {
    return {
      ok: false,
      exists: true,
      reason: 'VAULT_SIZE_LIMIT_EXCEEDED',
      bytes: raw.length,
      message: `La bóveda excede el límite permitido (${raw.length} bytes).`
    };
  }

  if (raw.length === 0 || isAllZeroBuffer(raw)) {
    return {
      ok: false,
      exists: true,
      reason: 'VAULT_EMPTY_OR_TRUNCATED',
      bytes: raw.length,
      message: `Archivo de bóveda vacío o truncado/relleno de ceros (${raw.length} bytes).`
    };
  }

  const text = raw.toString('utf8');
  if (text.includes('\u0000')) {
    return {
      ok: false,
      exists: true,
      reason: 'VAULT_JSON_INVALID',
      bytes: raw.length,
      message: 'La bóveda contiene bytes nulos (posible escritura interrumpida o corrupción).'
    };
  }

  let envelope;
  try {
    envelope = JSON.parse(text);
  } catch {
    return {
      ok: false,
      exists: true,
      reason: 'VAULT_JSON_INVALID',
      bytes: raw.length,
      message: 'El sobre cifrado de la bóveda no es JSON válido (archivo dañado o incompleto).'
    };
  }

  if (
    !isPlainObject(envelope) ||
    envelope.version !== 1 ||
    !isValidBase64Field(envelope.iv) ||
    !isValidBase64Field(envelope.tag) ||
    !isValidBase64Field(envelope.ciphertext)
  ) {
    return {
      ok: false,
      exists: true,
      reason: 'VAULT_FORMAT_INVALID',
      bytes: raw.length,
      message: 'El formato del sobre cifrado de la bóveda es inválido o no reconocido.'
    };
  }

  let plaintext;
  try {
    plaintext = decryptCredential(envelope, key, context);
  } catch {
    return {
      ok: false,
      exists: true,
      reason: 'VAULT_DECRYPT_AUTH_FAILED',
      bytes: raw.length,
      message: 'Falló el descifrado autenticado AES-256-GCM (clave incorrecta o datos alterados/corruptos).'
    };
  }

  let parsed;
  try {
    parsed = JSON.parse(plaintext);
  } catch {
    return {
      ok: false,
      exists: true,
      reason: 'VAULT_FORMAT_INVALID',
      bytes: raw.length,
      message: 'El contenido descifrado de la bóveda no es JSON válido.'
    };
  }

  if (!isPlainObject(parsed)) {
    return {
      ok: false,
      exists: true,
      reason: 'VAULT_FORMAT_INVALID',
      bytes: raw.length,
      message: 'La estructura raíz de la bóveda debe ser un objeto JSON.'
    };
  }

  return {
    ok: true,
    exists: true,
    reason: 'OK',
    bytes: raw.length,
    mtimeMs: stats.mtimeMs,
    keyCount: Object.keys(parsed).length,
    plaintextSha256: sha256Hex(plaintext),
    state: parsed
  };
}

function acquireFileLock(lockFile, { timeoutMs = DEFAULT_LOCK_TIMEOUT_MS, staleMs = DEFAULT_LOCK_STALE_MS } = {}) {
  const deadline = Date.now() + Math.max(200, timeoutMs);
  mkdirSync(dirname(lockFile), { recursive: true, mode: 0o700 });
  const token = `${process.pid}:${randomBytes(8).toString('hex')}`;
  const payload = JSON.stringify({ pid: process.pid, token, createdAt: Date.now() });

  while (true) {
    try {
      const fd = openSync(lockFile, 'wx', 0o600);
      try {
        writeSync(fd, payload, 0, 'utf8');
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      return {
        release() {
          try {
            const current = readFileSync(lockFile, 'utf8');
            if (current.includes(token)) unlinkSync(lockFile);
          } catch {}
        }
      };
    } catch (err) {
      if (err?.code !== 'EEXIST') {
        if (err?.code === 'EACCES' || err?.code === 'EPERM') {
          throw fail('VAULT_PERMISSION_DENIED', 'Sin permisos para crear bloqueo de escritura en la bóveda.', { reason: 'VAULT_PERMISSION_DENIED' });
        }
        throw fail('VAULT_WRITE_FAILED', `No se pudo adquirir bloqueo de bóveda (${err?.code || 'IO'}).`, { reason: 'LOCK_IO_ERROR' });
      }

      // Check stale lock (dead process or expired lock)
      let reclaimed = false;
      try {
        const st = statSync(lockFile);
        const ageMs = Date.now() - st.mtimeMs;
        let ownerPid = null;
        try {
          const parsed = JSON.parse(readFileSync(lockFile, 'utf8'));
          if (Number.isInteger(parsed?.pid)) ownerPid = parsed.pid;
        } catch {}
        const ownerDead = ownerPid !== null && !isProcessAlive(ownerPid);
        if ((ownerDead && ageMs > 500) || ageMs > staleMs) {
          try {
            unlinkSync(lockFile);
            reclaimed = true;
          } catch {}
        }
      } catch {}

      if (reclaimed) continue;

      if (Date.now() >= deadline) {
        throw fail('VAULT_LOCK_TIMEOUT', 'Tiempo de espera agotado esperando acceso exclusivo a la bóveda.', { reason: 'VAULT_LOCK_TIMEOUT' });
      }
      sleepSync(15 + Math.floor(Math.random() * 25));
    }
  }
}

function getBackupPaths(file) {
  const dir = dirname(file);
  const name = basename(file);
  return {
    backupsDir: join(dir, 'backups'),
    corruptedDir: join(dir, 'corrupted'),
    lastGoodFile: `${file}.last-good.enc`,
    lockFile: `${file}.lock`,
    backupPrefix: `${name}.`
  };
}

function listCandidateBackups(file) {
  const { backupsDir, lastGoodFile, backupPrefix } = getBackupPaths(file);
  const candidates = [];
  if (existsSync(lastGoodFile)) {
    try {
      const st = statSync(lastGoodFile);
      candidates.push({ path: lastGoodFile, kind: 'last_good', mtimeMs: st.mtimeMs, bytes: st.size });
    } catch {}
  }
  if (existsSync(backupsDir)) {
    try {
      const entries = readdirSync(backupsDir)
        .filter((n) => n.startsWith(backupPrefix) && n.endsWith('.bak.enc'))
        .map((n) => {
          const p = join(backupsDir, n);
          try {
            const st = statSync(p);
            return { path: p, kind: 'versioned_backup', name: n, mtimeMs: st.mtimeMs, bytes: st.size };
          } catch {
            return null;
          }
        })
        .filter(Boolean)
        .sort((a, b) => (b.mtimeMs - a.mtimeMs) || b.name.localeCompare(a.name));
      candidates.push(...entries);
    } catch {}
  }
  return candidates;
}

function createSingleStore({
  filePath,
  key,
  context,
  maxBackups = DEFAULT_VAULT_MAX_BACKUPS,
  lockTimeoutMs = DEFAULT_LOCK_TIMEOUT_MS,
  lockStaleMs = DEFAULT_LOCK_STALE_MS,
  onIncident = null,
  autoRecover = true,
  isSidecar = false
}) {
  const file = resolve(filePath);
  const retainedLimit = resolveMaxBackups(maxBackups);
  const paths = getBackupPaths(file);
  let state = {};
  let lastKnownMtimeMs = null;
  let lastKnownSize = null;
  let backupSeq = 0;
  let recoveryIncident = null;

  function recordFileStamp() {
    try {
      const st = statSync(file);
      lastKnownMtimeMs = st.mtimeMs;
      lastKnownSize = st.size;
    } catch {
      lastKnownMtimeMs = null;
      lastKnownSize = null;
    }
  }

  function writeEncryptedVerifiedToTarget(targetPath, encoded, expectedSha256) {
    mkdirSync(dirname(targetPath), { recursive: true, mode: 0o700 });
    const temp = `${targetPath}.${process.pid}.${randomBytes(12).toString('hex')}.tmp`;
    try {
      writeFileDurableAtomicTemp(temp, encoded);
      // Mandatory pre-commit read-back cryptographic and structural verification
      const check = inspectEncryptedFile(temp, key, context);
      if (!check.ok || check.plaintextSha256 !== expectedSha256) {
        throw fail('VAULT_WRITE_FAILED', 'La verificación criptográfica previa a confirmar la bóveda falló.', {
          reason: 'PRE_COMMIT_VERIFY_FAILED',
          inspectReason: check.reason
        });
      }
      renameWithWindowsRetry(temp, targetPath);
      return check;
    } catch (err) {
      try { unlinkSync(temp); } catch {}
      if (err?.code === 'VAULT_WRITE_FAILED' || err?.code === 'VAULT_SIZE_LIMIT_EXCEEDED') throw err;
      if (err?.code === 'EACCES' || err?.code === 'EPERM') {
        throw fail('VAULT_WRITE_FAILED', 'Permisos insuficientes al escribir en la bóveda.', { reason: 'VAULT_PERMISSION_DENIED' });
      }
      throw fail('VAULT_WRITE_FAILED', `Error de escritura atómica en la bóveda (${err?.code || 'IO'}).`, { reason: 'VAULT_IO_ERROR' });
    }
  }

  function updateLastGoodFromVerified(encoded, expectedSha256) {
    try {
      writeEncryptedVerifiedToTarget(paths.lastGoodFile, encoded, expectedSha256);
    } catch {
      // Never fail primary commit if last-good mirror fails transiently; versioned backups still exist.
    }
  }

  function archiveValidPrimaryToBackup() {
    if (!existsSync(file)) return null;
    const currentCheck = inspectEncryptedFile(file, key, context);
    // CRITICAL RULE: NEVER overwrite or rotate a corrupt primary into backups!
    if (!currentCheck.ok) return null;

    mkdirSync(paths.backupsDir, { recursive: true, mode: 0o700 });
    backupSeq += 1;
    const backupName = `${paths.backupPrefix}${safeTimestampTag()}.${String(backupSeq).padStart(4, '0')}.${randomBytes(3).toString('hex')}.bak.enc`;
    const backupTarget = join(paths.backupsDir, backupName);
    const tempBackup = `${backupTarget}.${process.pid}.tmp`;
    try {
      const raw = readFileSync(file, 'utf8');
      writeFileDurableAtomicTemp(tempBackup, raw);
      const verifiedBackup = inspectEncryptedFile(tempBackup, key, context);
      if (!verifiedBackup.ok || verifiedBackup.plaintextSha256 !== currentCheck.plaintextSha256) {
        unlinkSync(tempBackup);
        return null;
      }
      renameWithWindowsRetry(tempBackup, backupTarget);
      // Mirror verified primary into last-good file too
      updateLastGoodFromVerified(raw, currentCheck.plaintextSha256);
      pruneVersionedBackups();
      return backupTarget;
    } catch {
      try { unlinkSync(tempBackup); } catch {}
      return null;
    }
  }

  function pruneVersionedBackups() {
    if (!existsSync(paths.backupsDir)) return;
    let entries;
    try {
      entries = readdirSync(paths.backupsDir)
        .filter((n) => n.startsWith(paths.backupPrefix) && n.endsWith('.bak.enc'))
        .map((n) => {
          const p = join(paths.backupsDir, n);
          try {
            const st = statSync(p);
            return { name: n, path: p, mtimeMs: st.mtimeMs };
          } catch {
            return null;
          }
        })
        .filter(Boolean)
        .sort((a, b) => (b.mtimeMs - a.mtimeMs) || b.name.localeCompare(a.name));
    } catch {
      return;
    }

    if (entries.length <= retainedLimit) return;

    // Validate backups newest-first and keep AT LEAST `retainedLimit` genuinely valid decrypted backups!
    let validKept = 0;
    for (const entry of entries) {
      const check = inspectEncryptedFile(entry.path, key, context);
      if (check.ok) {
        validKept += 1;
        if (validKept > retainedLimit) {
          try { unlinkSync(entry.path); } catch {}
        }
      } else {
        // Only remove invalid/corrupt backup files once we already have at least retainedLimit valid ones
        if (validKept >= retainedLimit) {
          try { unlinkSync(entry.path); } catch {}
        }
      }
    }
  }

  function archiveCorruptedPrimary(reason) {
    if (!existsSync(file)) return null;
    try {
      mkdirSync(paths.corruptedDir, { recursive: true, mode: 0o700 });
      const dest = join(
        paths.corruptedDir,
        `${basename(file)}.corrupted.${safeTimestampTag()}.${randomBytes(3).toString('hex')}.enc`
      );
      copyFileSync(file, dest);
      return { archivedPath: dest, reason };
    } catch {
      return null;
    }
  }

  function tryRecoverFromBackups(primaryCheck) {
    const candidates = listCandidateBackups(file);
    let validFound = null;
    let validCount = 0;

    for (const cand of candidates) {
      const check = inspectEncryptedFile(cand.path, key, context);
      if (check.ok) {
        validCount += 1;
        if (!validFound) {
          validFound = { candidate: cand, check };
        }
      }
    }

    if (!validFound) {
      return {
        recovered: false,
        backupsInspected: candidates.length,
        validBackupsFound: 0
      };
    }

    // Preserve corrupted primary copy for forensics — NEVER delete archived copies
    const archived = archiveCorruptedPrimary(primaryCheck.reason);
    const backupRaw = readFileSync(validFound.candidate.path, 'utf8');
    writeEncryptedVerifiedToTarget(file, backupRaw, validFound.check.plaintextSha256);
    state = validFound.check.state;
    recordFileStamp();

    recoveryIncident = {
      recovered: true,
      at: new Date().toISOString(),
      store: isSidecar ? 'editorial_metadata' : 'credentials_primary',
      primaryFailureReason: primaryCheck.reason,
      primaryFailureMessage: primaryCheck.message,
      primaryBytes: primaryCheck.bytes,
      archivedCorruptedPath: archived?.archivedPath ?? null,
      restoredFrom: validFound.candidate.path,
      restoredFromKind: validFound.candidate.kind,
      restoredKeyCount: validFound.check.keyCount,
      backupsInspected: candidates.length,
      validBackupsAvailable: validCount,
      message: `Bóveda recuperada automáticamente desde respaldo cifrado verificado tras detectar ${primaryCheck.reason}. La copia dañada se archivó sin eliminarla.`
    };

    if (typeof onIncident === 'function') {
      try { onIncident(recoveryIncident); } catch {}
    }

    return {
      recovered: true,
      backupsInspected: candidates.length,
      validBackupsFound: validCount,
      incident: recoveryIncident
    };
  }

  function openOrRecover() {
    const primaryCheck = inspectEncryptedFile(file, key, context);
    if (primaryCheck.ok) {
      state = primaryCheck.state;
      recordFileStamp();
      // Ensure at least a last-good backup exists for pre-existing valid vaults without overwriting primary
      if (!existsSync(paths.lastGoodFile)) {
        try {
          const raw = readFileSync(file, 'utf8');
          updateLastGoodFromVerified(raw, primaryCheck.plaintextSha256);
        } catch {}
      }
      return;
    }

    if (primaryCheck.reason === 'VAULT_SIZE_LIMIT_EXCEEDED') {
      throw fail('VAULT_SIZE_LIMIT_EXCEEDED', primaryCheck.message, {
        reason: primaryCheck.reason,
        diagnostic: primaryCheck
      });
    }

    if (primaryCheck.reason === 'VAULT_PERMISSION_DENIED') {
      throw fail('VAULT_PERMISSION_DENIED', primaryCheck.message, {
        reason: primaryCheck.reason,
        diagnostic: primaryCheck
      });
    }

    if (primaryCheck.reason === 'VAULT_NOT_FOUND') {
      // Check if valid backups exist even though primary is missing (e.g. interrupted replacement)
      if (autoRecover) {
        const candidates = listCandidateBackups(file);
        if (candidates.length > 0) {
          const lock = acquireFileLock(paths.lockFile, { timeoutMs: lockTimeoutMs, staleMs: lockStaleMs });
          try {
            const recovered = tryRecoverFromBackups(primaryCheck);
            if (recovered.recovered) return;
          } finally {
            lock.release();
          }
        }
      }
      state = {};
      recordFileStamp();
      return;
    }

    // Primary file exists and failed JSON/format/truncation/auth check.
    // Attempt automatic recovery from latest cryptographically verified backup if available.
    // NOTE: If wrong key was provided, NO backup will decrypt with the wrong key either, so we fail closed!
    if (autoRecover) {
      const lock = acquireFileLock(paths.lockFile, { timeoutMs: lockTimeoutMs, staleMs: lockStaleMs });
      try {
        // Re-check inside lock in case another process just completed a write or recovery
        const recheck = inspectEncryptedFile(file, key, context);
        if (recheck.ok) {
          state = recheck.state;
          recordFileStamp();
          return;
        }
        const recovery = tryRecoverFromBackups(recheck);
        if (recovery.recovered) return;

        // NEVER silently reinitialize or overwrite a damaged vault!
        throw fail('VAULT_UNLOCK_FAILED', recheck.message, {
          reason: recheck.reason,
          diagnostic: {
            reason: recheck.reason,
            message: recheck.message,
            bytes: recheck.bytes,
            backupsInspected: recovery.backupsInspected,
            validBackupsFound: recovery.validBackupsFound,
            recoveryAttempted: true,
            reinitialized: false
          }
        });
      } finally {
        lock.release();
      }
    }

    throw fail('VAULT_UNLOCK_FAILED', primaryCheck.message, {
      reason: primaryCheck.reason,
      diagnostic: {
        reason: primaryCheck.reason,
        message: primaryCheck.message,
        bytes: primaryCheck.bytes,
        recoveryAttempted: false,
        reinitialized: false
      }
    });
  }

  function refreshFromDiskIfChanged() {
    try {
      const st = statSync(file);
      if (st.mtimeMs !== lastKnownMtimeMs || st.size !== lastKnownSize) {
        const check = inspectEncryptedFile(file, key, context);
        if (check.ok) {
          state = check.state;
          lastKnownMtimeMs = st.mtimeMs;
          lastKnownSize = st.size;
        }
      }
    } catch {}
  }

  function mutate(updater) {
    const lock = acquireFileLock(paths.lockFile, { timeoutMs: lockTimeoutMs, staleMs: lockStaleMs });
    try {
      // Reload latest committed disk state inside the lock so concurrent writers never lose updates!
      if (existsSync(file)) {
        const diskCheck = inspectEncryptedFile(file, key, context);
        if (diskCheck.ok) {
          state = diskCheck.state;
        } else if (autoRecover) {
          const rec = tryRecoverFromBackups(diskCheck);
          if (!rec.recovered) {
            throw fail('VAULT_UNLOCK_FAILED', `No se puede escribir sobre una bóveda dañada sin respaldo válido (${diskCheck.reason}).`, {
              reason: diskCheck.reason
            });
          }
        } else {
          throw fail('VAULT_UNLOCK_FAILED', `No se puede escribir sobre una bóveda dañada (${diskCheck.reason}).`, {
            reason: diskCheck.reason
          });
        }
      }

      const draft = structuredClone(state);
      const next = updater(draft);
      if (!isPlainObject(next)) {
        throw fail('VAULT_FORMAT_INVALID', 'El estado interno de la bóveda debe ser un objeto JSON.');
      }

      const plaintext = JSON.stringify(next);
      const expectedSha256 = sha256Hex(plaintext);
      const encoded = JSON.stringify(encryptCredential(plaintext, key, context));
      if (Buffer.byteLength(encoded, 'utf8') > MAX_VAULT_BYTES) {
        throw fail('VAULT_SIZE_LIMIT_EXCEEDED', 'El tamaño de la bóveda excede el límite permitido de 64 MiB.', {
          reason: 'VAULT_SIZE_LIMIT_EXCEEDED'
        });
      }

      // Preserve current valid primary as versioned encrypted backup BEFORE replacing it!
      archiveValidPrimaryToBackup();

      // Atomic durable temp write + pre-commit decrypt verify + Windows-safe rename
      writeEncryptedVerifiedToTarget(file, encoded, expectedSha256);

      // Keep last-good mirror in sync after initial creation or update
      updateLastGoodFromVerified(encoded, expectedSha256);

      state = next;
      recordFileStamp();
    } finally {
      lock.release();
    }
  }

  function verifyBackups() {
    const candidates = listCandidateBackups(file);
    return candidates.map((c) => {
      const check = inspectEncryptedFile(c.path, key, context);
      return {
        path: c.path,
        kind: c.kind,
        bytes: c.bytes,
        mtime: new Date(c.mtimeMs).toISOString(),
        valid: check.ok,
        reason: check.reason,
        keyCount: check.ok ? check.keyCount : 0
      };
    });
  }

  function getHealth() {
    const primary = inspectEncryptedFile(file, key, context);
    const backups = verifyBackups();
    const validBackups = backups.filter((b) => b.valid);
    let corruptedArchives = [];
    if (existsSync(paths.corruptedDir)) {
      try {
        corruptedArchives = readdirSync(paths.corruptedDir)
          .filter((n) => n.startsWith(`${basename(file)}.corrupted.`))
          .map((n) => join(paths.corruptedDir, n));
      } catch {}
    }
    return {
      path: file,
      exists: primary.exists,
      healthy: primary.ok || (!primary.exists && Object.keys(state).length === 0),
      reason: primary.reason,
      bytes: primary.bytes,
      keyCount: primary.ok ? primary.keyCount : Object.keys(state).length,
      maxBackupsConfigured: retainedLimit,
      totalBackups: backups.length,
      validBackupsCount: validBackups.length,
      lastGoodPresent: existsSync(paths.lastGoodFile),
      corruptedArchivesCount: corruptedArchives.length,
      recoveryIncident: recoveryIncident ? { ...recoveryIncident } : null
    };
  }

  openOrRecover();

  return {
    file,
    get(name) {
      refreshFromDiskIfChanged();
      return Object.hasOwn(state, name) ? structuredClone(state[name]) : null;
    },
    has(name) {
      refreshFromDiskIfChanged();
      return Object.hasOwn(state, name);
    },
    keys() {
      refreshFromDiskIfChanged();
      return Object.keys(state);
    },
    set(name, value) {
      mutate((draft) => {
        draft[name] = structuredClone(value);
        return draft;
      });
    },
    setMany(entries) {
      mutate((draft) => {
        for (const [k, v] of Object.entries(entries)) {
          draft[k] = structuredClone(v);
        }
        return draft;
      });
    },
    remove(name) {
      mutate((draft) => {
        delete draft[name];
        return draft;
      });
    },
    removeMany(names) {
      mutate((draft) => {
        for (const k of names) delete draft[k];
        return draft;
      });
    },
    snapshot() {
      refreshFromDiskIfChanged();
      return structuredClone(state);
    },
    verifyBackups,
    getHealth,
    getRecoveryIncident() {
      return recoveryIncident ? { ...recoveryIncident } : null;
    }
  };
}

/**
 * Full non-secret diagnostic probe of a vault file and its backups (safe for CLI/PowerShell checks).
 */
export function diagnoseVaultFile({
  path,
  key,
  metadataPath = null
} = {}) {
  if (typeof path !== 'string' || !path || !Buffer.isBuffer(key) || key.length !== 32) {
    throw fail('VAULT_CONFIGURATION_INVALID', 'Ruta de bóveda y clave maestra de 32 bytes requeridas.');
  }
  const primaryFile = resolve(path);
  const primaryCheck = inspectEncryptedFile(primaryFile, key, CREDENTIAL_CONTEXT);
  const backups = listCandidateBackups(primaryFile).map((c) => {
    const res = inspectEncryptedFile(c.path, key, CREDENTIAL_CONTEXT);
    return {
      path: c.path,
      kind: c.kind,
      bytes: c.bytes,
      mtime: new Date(c.mtimeMs).toISOString(),
      valid: res.ok,
      reason: res.reason,
      keyCount: res.ok ? res.keyCount : 0
    };
  });
  const validBackups = backups.filter((b) => b.valid);

  let metadataReport = null;
  if (metadataPath) {
    const metaFile = resolve(metadataPath);
    const metaCheck = inspectEncryptedFile(metaFile, key, METADATA_CONTEXT);
    const metaBackups = listCandidateBackups(metaFile).map((c) => {
      const res = inspectEncryptedFile(c.path, key, METADATA_CONTEXT);
      return { path: c.path, kind: c.kind, bytes: c.bytes, valid: res.ok, reason: res.reason };
    });
    metadataReport = {
      path: metaFile,
      exists: metaCheck.exists,
      ok: metaCheck.ok,
      reason: metaCheck.reason,
      bytes: metaCheck.bytes,
      keyCount: metaCheck.ok ? metaCheck.keyCount : 0,
      validBackupsCount: metaBackups.filter((b) => b.valid).length
    };
  }

  return {
    path: primaryFile,
    exists: primaryCheck.exists,
    ok: primaryCheck.ok,
    reason: primaryCheck.reason,
    message: primaryCheck.message || 'OK',
    bytes: primaryCheck.bytes,
    keyCount: primaryCheck.ok ? primaryCheck.keyCount : 0,
    recoverable: !primaryCheck.ok && validBackups.length > 0,
    backupsTotal: backups.length,
    validBackupsCount: validBackups.length,
    backups,
    metadataStore: metadataReport
  };
}

export function createEncryptedVault({
  path,
  key,
  separateMetadata = false,
  metadataPath = null,
  maxBackups = DEFAULT_VAULT_MAX_BACKUPS,
  lockTimeoutMs = DEFAULT_LOCK_TIMEOUT_MS,
  lockStaleMs = DEFAULT_LOCK_STALE_MS,
  onIncident = null,
  autoRecover = true
}) {
  if (typeof path !== 'string' || !path || !Buffer.isBuffer(key) || key.length !== 32) {
    throw fail('VAULT_CONFIGURATION_INVALID', 'Configuración de bóveda inválida.');
  }

  const primary = createSingleStore({
    filePath: path,
    key,
    context: CREDENTIAL_CONTEXT,
    maxBackups,
    lockTimeoutMs,
    lockStaleMs,
    onIncident,
    autoRecover,
    isSidecar: false
  });

  const useSplit = Boolean(separateMetadata || metadataPath);
  const resolvedMetaPath = useSplit
    ? resolve(metadataPath || join(dirname(resolve(path)), 'editorial-state.enc'))
    : null;

  const metadataStore = useSplit
    ? createSingleStore({
        filePath: resolvedMetaPath,
        key,
        context: METADATA_CONTEXT,
        maxBackups,
        lockTimeoutMs,
        lockStaleMs,
        onIncident,
        autoRecover,
        isSidecar: true
      })
    : null;

  function isMetadataKey(name) {
    return Boolean(metadataStore) && METADATA_KEY_SET.has(String(name));
  }

  function migrateMetadataToSidecar() {
    if (!metadataStore) {
      return { migrated: false, reason: 'SPLIT_STORAGE_NOT_ENABLED', movedKeys: [] };
    }
    const primarySnap = primary.snapshot();
    const toMove = {};
    const movedKeys = [];
    for (const k of METADATA_VAULT_KEYS) {
      if (Object.hasOwn(primarySnap, k)) {
        // Keep sidecar value if already newer/present, otherwise copy from primary
        if (!metadataStore.has(k)) {
          toMove[k] = primarySnap[k];
        }
        movedKeys.push(k);
      }
    }
    if (movedKeys.length === 0) {
      return { migrated: true, movedKeys: [], message: 'No había metadatos editoriales pendientes de migrar en la bóveda principal.' };
    }
    // 1. Write & cryptographically verify into sidecar FIRST
    if (Object.keys(toMove).length > 0) {
      metadataStore.setMany(toMove);
    }
    // 2. Verify sidecar read-back before pruning legacy keys from primary
    for (const k of movedKeys) {
      if (!metadataStore.has(k)) {
        throw fail('VAULT_MIGRATION_VERIFY_FAILED', `No se pudo verificar la clave migrada (${k}) en el almacén editorial.`);
      }
    }
    // 3. Remove migrated operational keys from primary (primary automatically backs up pre-migration state!)
    primary.removeMany(movedKeys);
    return {
      migrated: true,
      reversible: true,
      movedKeys,
      primaryPath: primary.file,
      metadataPath: metadataStore.file
    };
  }

  function rollbackMetadataToUnified() {
    if (!metadataStore) {
      return { rolledBack: false, reason: 'SPLIT_STORAGE_NOT_ENABLED', restoredKeys: [] };
    }
    const metaSnap = metadataStore.snapshot();
    const keys = Object.keys(metaSnap);
    if (keys.length === 0) {
      return { rolledBack: true, restoredKeys: [] };
    }
    primary.setMany(metaSnap);
    return {
      rolledBack: true,
      restoredKeys: keys,
      primaryPath: primary.file,
      metadataPath: metadataStore.file
    };
  }

  return {
    get(name) {
      if (isMetadataKey(name)) {
        if (metadataStore.has(name)) return metadataStore.get(name);
        // Compatible fallback read from primary if not yet migrated
        return primary.get(name);
      }
      return primary.get(name);
    },
    set(name, value) {
      if (isMetadataKey(name)) {
        metadataStore.set(name, value);
        return;
      }
      primary.set(name, value);
    },
    remove(name) {
      if (isMetadataKey(name)) {
        if (metadataStore.has(name)) metadataStore.remove(name);
        if (primary.has(name)) primary.remove(name);
        return;
      }
      primary.remove(name);
    },
    getHealth() {
      const pHealth = primary.getHealth();
      const mHealth = metadataStore ? metadataStore.getHealth() : null;
      const incidents = [pHealth.recoveryIncident, mHealth?.recoveryIncident].filter(Boolean);
      return {
        healthy: pHealth.healthy && (!mHealth || mHealth.healthy),
        splitStorageEnabled: Boolean(metadataStore),
        primary: pHealth,
        metadata: mHealth,
        recoveryIncidents: incidents
      };
    },
    verifyBackups() {
      return {
        primary: primary.verifyBackups(),
        metadata: metadataStore ? metadataStore.verifyBackups() : []
      };
    },
    getRecoveryIncidents() {
      return [primary.getRecoveryIncident(), metadataStore?.getRecoveryIncident()].filter(Boolean);
    },
    migrateMetadataToSidecar,
    rollbackMetadataToUnified
  };
}

export function vaultFromEnvironment(env = process.env) {
  if (!env.MR_VAULT_PATH && !env.MR_VAULT_KEY) return null;
  if (!env.MR_VAULT_PATH || !/^[a-fA-F0-9]{64}$/.test(env.MR_VAULT_KEY ?? '')) {
    throw fail('VAULT_CONFIGURATION_INVALID', 'Variables MR_VAULT_PATH o MR_VAULT_KEY inválidas.');
  }
  const key = Buffer.from(env.MR_VAULT_KEY, 'hex');
  delete env.MR_VAULT_KEY;
  const maxBackups = resolveMaxBackups(env.MR_VAULT_MAX_BACKUPS);
  const separateMetadata = env.MR_VAULT_SPLIT_METADATA !== 'false';
  const metadataPath = env.MR_VAULT_METADATA_PATH || null;
  const vault = createEncryptedVault({
    path: env.MR_VAULT_PATH,
    key,
    separateMetadata,
    metadataPath,
    maxBackups,
    onIncident: (incident) => {
      // Non-secret operational warning so recovery is never hidden from the owner!
      process.stderr.write(
        `[MR-VAULT-RECOVERY] ${incident.at} store=${incident.store} reason=${incident.primaryFailureReason} ` +
        `archived=${incident.archivedCorruptedPath || 'none'} restoredFrom=${incident.restoredFrom}\n`
      );
    }
  });
  // Cleanly isolate any legacy editorial/operational metadata from connections.enc on startup
  // (primary is backed up & sidecar is cryptographically verified before touching primary).
  if (separateMetadata) {
    try { vault.migrateMetadataToSidecar(); } catch {}
  }
  return vault;
}
