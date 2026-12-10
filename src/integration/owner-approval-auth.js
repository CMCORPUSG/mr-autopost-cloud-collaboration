// Independent Persistent Owner Publishing Approval Manager — MR AUTOPOST CLOUD
// - Completely independent from connections.enc, master.dpapi, OAuth, Muse Bearer, and Cloudflare tokens.
// - Never stores plaintext approval passwords, never exposes secrets to browser/localStorage/logs,
//   and never uses default backdoor passwords.
// - Uses scrypt (N=16384, r=8, p=1) + timingSafeEqual verification, progressive lockout on brute force,
//   configurable session TTL, optional restart-safe local authorization grant, and Windows-local recovery.

import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';

const ALLOWED_TTL_MINUTES = Object.freeze([30, 240, 480, 1440, 10080]);
const DEFAULT_TTL_MINUTES = 480; // 8 hours
const MIN_KEY_LENGTH = 8;
const MAX_KEY_LENGTH = 256;
const RECOVERY_TTL_MS = 10 * 60_000;

const fail = (code, message, status = 400, extra = {}) =>
  Object.assign(new Error(message || code), { code, status, ...extra });

function syncPauseMs(ms) {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch {
    const end = Date.now() + ms;
    while (Date.now() < end) {}
  }
}

function atomicWriteJson(filePath, obj) {
  const dir = dirname(filePath);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = `${filePath}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
  let lastErr = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      renameSync(tmp, filePath);
      return;
    } catch (err) {
      lastErr = err;
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(err?.code) || attempt === 4) break;
      syncPauseMs(20 * (attempt + 1));
    }
  }
  try { rmSync(tmp, { force: true }); } catch {}
  throw lastErr;
}

function hashSecret(secret, saltHex) {
  return scryptSync(String(secret), Buffer.from(saltHex, 'hex'), 32, { N: 16384, r: 8, p: 1 }).toString('hex');
}

function safeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length || a.length === 0) return false;
  try {
    return timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
  } catch {
    return false;
  }
}

function normalizeTtl(ttlMinutes) {
  const n = Number(ttlMinutes);
  if (!Number.isFinite(n)) return DEFAULT_TTL_MINUTES;
  if (ALLOWED_TTL_MINUTES.includes(n)) return n;
  return Math.max(5, Math.min(10080, Math.round(n)));
}

export function createOwnerApprovalAuth({
  approvalPath = null,
  now = Date.now
} = {}) {
  const resolvedPath = approvalPath ? resolve(approvalPath) : null;
  const sessionGrantPath = resolvedPath ? join(dirname(resolvedPath), 'owner-approval-session.json') : null;
  const recoveryCodePath = resolvedPath ? join(dirname(resolvedPath), 'owner-recovery-code.txt') : null;

  const memorySessions = new Map(); // sessionId -> { expiresAtMs, persistent }
  let failedAttempts = 0;
  let lockoutUntilMs = 0;
  let failedRecoveryAttempts = 0;
  let recoveryLockoutUntilMs = 0;
  let pendingRecovery = null; // { codeHash, expiresAtMs }

  function loadStore() {
    if (!resolvedPath || !existsSync(resolvedPath)) return null;
    try {
      const parsed = JSON.parse(readFileSync(resolvedPath, 'utf8'));
      if (parsed && parsed.version === 1 && typeof parsed.hashHex === 'string' && typeof parsed.saltHex === 'string') {
        return parsed;
      }
    } catch {}
    return null;
  }

  function saveStore(record) {
    if (!resolvedPath) return;
    atomicWriteJson(resolvedPath, record);
  }

  function clearPersistentGrant() {
    if (!sessionGrantPath) return;
    try { rmSync(sessionGrantPath, { force: true }); } catch {}
  }

  function writePersistentGrant(store, expiresAtMs) {
    if (!sessionGrantPath || !store?.sessionSigningKeyHex) return;
    const payload = {
      expiresAtMs,
      ttlMinutes: store.defaultTtlMinutes || DEFAULT_TTL_MINUTES,
      updatedAt: new Date(now()).toISOString()
    };
    const sig = createHmac('sha256', Buffer.from(store.sessionSigningKeyHex, 'hex'))
      .update(`${payload.expiresAtMs}:${payload.ttlMinutes}:${payload.updatedAt}`)
      .digest('hex');
    atomicWriteJson(sessionGrantPath, { ...payload, hmac: sig });
  }

  function readValidPersistentGrant() {
    const store = loadStore();
    if (!store || !sessionGrantPath || !existsSync(sessionGrantPath)) return null;
    try {
      const g = JSON.parse(readFileSync(sessionGrantPath, 'utf8'));
      if (!Number.isFinite(g?.expiresAtMs) || g.expiresAtMs <= now()) {
        clearPersistentGrant();
        return null;
      }
      const expected = createHmac('sha256', Buffer.from(store.sessionSigningKeyHex || '', 'hex'))
        .update(`${g.expiresAtMs}:${g.ttlMinutes}:${g.updatedAt}`)
        .digest('hex');
      if (!safeEqualHex(expected, g.hmac)) {
        clearPersistentGrant();
        return null;
      }
      return { expiresAtMs: g.expiresAtMs, ttlMinutes: g.ttlMinutes, persistent: true };
    } catch {
      clearPersistentGrant();
      return null;
    }
  }

  function validateNewPassword(key, confirmKey) {
    const raw = String(key ?? '');
    if (raw.length < MIN_KEY_LENGTH) {
      throw fail('OWNER_KEY_TOO_SHORT', `La clave de aprobación del propietario debe tener al menos ${MIN_KEY_LENGTH} caracteres.`, 400);
    }
    if (raw.length > MAX_KEY_LENGTH) {
      throw fail('OWNER_KEY_TOO_LONG', 'La clave de aprobación supera la longitud máxima permitida.', 400);
    }
    if (confirmKey !== undefined && String(confirmKey) !== raw) {
      throw fail('OWNER_KEY_MISMATCH', 'La clave y su confirmación no coinciden.', 400);
    }
    return raw;
  }

  function isAuthorized(sessionId = 'default') {
    const mem = memorySessions.get(String(sessionId || 'default'));
    if (mem) {
      if (mem.expiresAtMs > now()) return true;
      memorySessions.delete(String(sessionId || 'default'));
    }
    const grant = readValidPersistentGrant();
    return Boolean(grant);
  }

  function getStatus(sessionId = 'default') {
    const store = loadStore();
    const configured = Boolean(store);
    const sid = String(sessionId || 'default');
    let mem = memorySessions.get(sid);
    if (mem && mem.expiresAtMs <= now()) {
      memorySessions.delete(sid);
      mem = null;
    }
    const grant = mem ? null : readValidPersistentGrant();
    const active = mem || grant;
    const locked = lockoutUntilMs > now();

    return {
      configured,
      unlocked: Boolean(active),
      expiresAt: active ? new Date(active.expiresAtMs).toISOString() : null,
      persistentAcrossRestarts: Boolean(active?.persistent ?? store?.defaultPersistAcrossRestarts ?? false),
      defaultTtlMinutes: store?.defaultTtlMinutes || DEFAULT_TTL_MINUTES,
      allowedTtlMinutes: [...ALLOWED_TTL_MINUTES],
      lockedOut: locked,
      lockoutSecondsRemaining: locked ? Math.ceil((lockoutUntilMs - now()) / 1000) : 0,
      recoveryPending: Boolean(pendingRecovery && pendingRecovery.expiresAtMs > now()),
      keyOriginNote: 'Clave privada independiente del propietario para autorizar publicaciones reales. No altera connections.enc, master.dpapi, OAuth, Muse ni Cloudflare.',
      updatedAt: store?.updatedAt ?? null
    };
  }

  function setup({ newKey, confirmKey, ttlMinutes = DEFAULT_TTL_MINUTES, persistAcrossRestarts = true, sessionId = 'default' } = {}) {
    if (loadStore()) {
      throw fail('OWNER_KEY_ALREADY_CONFIGURED', 'La clave del propietario ya existe. Usa Cambiar clave o Recuperar clave si la olvidaste.', 409);
    }
    const raw = validateNewPassword(newKey, confirmKey);
    const saltHex = randomBytes(32).toString('hex');
    const record = {
      version: 1,
      kdf: 'scrypt',
      params: { N: 16384, r: 8, p: 1, keylen: 32 },
      saltHex,
      hashHex: hashSecret(raw, saltHex),
      sessionSigningKeyHex: randomBytes(32).toString('hex'),
      defaultTtlMinutes: normalizeTtl(ttlMinutes),
      defaultPersistAcrossRestarts: Boolean(persistAcrossRestarts),
      createdAt: new Date(now()).toISOString(),
      updatedAt: new Date(now()).toISOString()
    };
    saveStore(record);
    return authorize({ key: raw, ttlMinutes: record.defaultTtlMinutes, persistAcrossRestarts: record.defaultPersistAcrossRestarts, sessionId });
  }

  function verifyPassword(rawKey) {
    if (lockoutUntilMs > now()) {
      const secs = Math.ceil((lockoutUntilMs - now()) / 1000);
      throw fail('OWNER_KEY_LOCKED', `Demasiados intentos incorrectos. Espera ${secs}s antes de reintentar.`, 429, { retryAfterSeconds: secs });
    }
    const store = loadStore();
    if (!store) {
      throw fail('OWNER_KEY_NOT_CONFIGURED', 'Primero crea tu clave única de aprobación en Configuración → Seguridad.', 409);
    }
    const candidateHex = hashSecret(String(rawKey ?? ''), store.saltHex);
    if (!safeEqualHex(candidateHex, store.hashHex)) {
      failedAttempts += 1;
      if (failedAttempts >= 5) {
        const penaltyMs = failedAttempts >= 8 ? 120_000 : 30_000;
        lockoutUntilMs = now() + penaltyMs;
      }
      throw fail('OWNER_KEY_INVALID', 'Clave de aprobación del propietario incorrecta.', 403);
    }
    failedAttempts = 0;
    lockoutUntilMs = 0;
    return store;
  }

  function authorize({ key, ttlMinutes = null, persistAcrossRestarts = null, sessionId = 'default' } = {}) {
    const store = verifyPassword(key);
    const ttl = normalizeTtl(ttlMinutes ?? store.defaultTtlMinutes);
    const persistent = persistAcrossRestarts === null ? Boolean(store.defaultPersistAcrossRestarts) : Boolean(persistAcrossRestarts);
    const expiresAtMs = now() + ttl * 60_000;
    memorySessions.set(String(sessionId || 'default'), { expiresAtMs, persistent });
    if (persistent) writePersistentGrant(store, expiresAtMs);
    else clearPersistentGrant();
    return getStatus(sessionId);
  }

  function changeKey({ currentKey, newKey, confirmKey, ttlMinutes = null, persistAcrossRestarts = null, sessionId = 'default' } = {}) {
    const store = verifyPassword(currentKey);
    const raw = validateNewPassword(newKey, confirmKey);
    const saltHex = randomBytes(32).toString('hex');
    const nextStore = {
      ...store,
      saltHex,
      hashHex: hashSecret(raw, saltHex),
      sessionSigningKeyHex: randomBytes(32).toString('hex'),
      defaultTtlMinutes: ttlMinutes !== null ? normalizeTtl(ttlMinutes) : (store.defaultTtlMinutes || DEFAULT_TTL_MINUTES),
      defaultPersistAcrossRestarts: persistAcrossRestarts !== null ? Boolean(persistAcrossRestarts) : Boolean(store.defaultPersistAcrossRestarts),
      updatedAt: new Date(now()).toISOString()
    };
    saveStore(nextStore);
    memorySessions.clear();
    clearPersistentGrant();
    return authorize({ key: raw, ttlMinutes: nextStore.defaultTtlMinutes, persistAcrossRestarts: nextStore.defaultPersistAcrossRestarts, sessionId });
  }

  function revoke(sessionId = 'default') {
    memorySessions.delete(String(sessionId || 'default'));
    clearPersistentGrant();
    return getStatus(sessionId);
  }

  function requestRecovery() {
    if (!loadStore()) {
      throw fail('OWNER_KEY_NOT_CONFIGURED', 'No existe una clave configurada aún; crea una directamente.', 409);
    }
    const code = randomBytes(4).toString('hex').toUpperCase();
    const expiresAtMs = now() + RECOVERY_TTL_MS;
    failedRecoveryAttempts = 0;
    recoveryLockoutUntilMs = 0;
    pendingRecovery = { codeHash: createHmac('sha256', Buffer.from(code, 'utf8')).update('mr-recovery-v1').digest('hex'), expiresAtMs };
    if (recoveryCodePath) {
      mkdirSync(dirname(recoveryCodePath), { recursive: true, mode: 0o700 });
      writeFileSync(
        recoveryCodePath,
        `MR AUTOPOST CLOUD - CODIGO LOCAL DE RECUPERACION DE CLAVE DE APROBACION\nCodigo: ${code}\nExpira: ${new Date(expiresAtMs).toISOString()}\nNo compartas este codigo ni afecta connections.enc.\n`,
        { encoding: 'utf8', mode: 0o600 }
      );
    }
    return {
      recoveryRequested: true,
      recoveryFilePath: recoveryCodePath,
      expiresAt: new Date(expiresAtMs).toISOString(),
      note: 'Código único de recuperación generado localmente para el propietario de Windows. No afecta la bóveda DPAPI ni tus cuentas conectadas.'
    };
  }

  function confirmRecovery({ recoveryCode, newKey, confirmKey, ttlMinutes = DEFAULT_TTL_MINUTES, persistAcrossRestarts = true, sessionId = 'default' } = {}) {
    if (recoveryLockoutUntilMs > now()) {
      const waitSec = Math.max(1, Math.ceil((recoveryLockoutUntilMs - now()) / 1000));
      throw fail('OWNER_RECOVERY_LOCKED', `Demasiados intentos fallidos de recuperación. Espera ${waitSec}s y solicita un nuevo código.`, 429, { retryAfterSeconds: waitSec });
    }
    if (!pendingRecovery || pendingRecovery.expiresAtMs <= now()) {
      pendingRecovery = null;
      throw fail('RECOVERY_CODE_EXPIRED', 'Solicita un nuevo código local de recuperación antes de restablecer la clave.', 410);
    }
    const cleaned = String(recoveryCode ?? '').trim().toUpperCase();
    const candidate = createHmac('sha256', Buffer.from(cleaned, 'utf8')).update('mr-recovery-v1').digest('hex');
    if (!safeEqualHex(candidate, pendingRecovery.codeHash)) {
      failedRecoveryAttempts += 1;
      if (failedRecoveryAttempts >= 5) {
        pendingRecovery = null;
        recoveryLockoutUntilMs = now() + 5 * 60_000;
        if (recoveryCodePath) {
          try { rmSync(recoveryCodePath, { force: true }); } catch {}
        }
        throw fail('OWNER_RECOVERY_LOCKED', 'Se invalidó el código tras 5 intentos fallidos. Espera antes de solicitar uno nuevo.', 429);
      }
      throw fail('RECOVERY_CODE_INVALID', 'Código local de recuperación incorrecto.', 403);
    }
    failedRecoveryAttempts = 0;
    recoveryLockoutUntilMs = 0;
    pendingRecovery = null;
    if (recoveryCodePath) {
      try { rmSync(recoveryCodePath, { force: true }); } catch {}
    }

    const raw = validateNewPassword(newKey, confirmKey);
    const prev = loadStore();
    const saltHex = randomBytes(32).toString('hex');
    const nextStore = {
      version: 1,
      kdf: 'scrypt',
      params: { N: 16384, r: 8, p: 1, keylen: 32 },
      saltHex,
      hashHex: hashSecret(raw, saltHex),
      sessionSigningKeyHex: randomBytes(32).toString('hex'),
      defaultTtlMinutes: normalizeTtl(ttlMinutes ?? prev?.defaultTtlMinutes ?? DEFAULT_TTL_MINUTES),
      defaultPersistAcrossRestarts: Boolean(persistAcrossRestarts),
      createdAt: prev?.createdAt || new Date(now()).toISOString(),
      updatedAt: new Date(now()).toISOString()
    };
    saveStore(nextStore);
    memorySessions.clear();
    clearPersistentGrant();
    return authorize({ key: raw, ttlMinutes: nextStore.defaultTtlMinutes, persistAcrossRestarts: nextStore.defaultPersistAcrossRestarts, sessionId });
  }

  return {
    getStatus,
    isAuthorized,
    setup,
    authorize,
    changeKey,
    revoke,
    requestRecovery,
    confirmRecovery
  };
}
