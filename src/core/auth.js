import { randomBytes, scryptSync, timingSafeEqual, createHash, createCipheriv, createDecipheriv } from 'node:crypto';
import { requireThat } from './errors.js';

export function hashPassword(password, salt = randomBytes(16)) {
  requireThat(typeof password === 'string' && password.length >= 12, 'WEAK_PASSWORD',
    'Password must contain at least 12 characters');
  const saltBytes = Buffer.isBuffer(salt) ? salt : Buffer.from(salt, 'hex');
  return `scrypt$${saltBytes.toString('hex')}$${scryptSync(password, saltBytes, 64).toString('hex')}`;
}

export function verifyPassword(password, stored) {
  const [algorithm, salt, expected] = String(stored).split('$');
  if (algorithm !== 'scrypt' || !/^[a-f0-9]{32}$/.test(salt ?? '') || !/^[a-f0-9]{128}$/.test(expected ?? '')) return false;
  const calculated = scryptSync(password, Buffer.from(salt, 'hex'), 64);
  return timingSafeEqual(calculated, Buffer.from(expected, 'hex'));
}

export function newSessionToken() { return randomBytes(32).toString('base64url'); }
export function tokenHash(token) { return createHash('sha256').update(token).digest('hex'); }

export function authorizeChannel({ actorId, channelId, memberships, requiredRole = 'editor' }) {
  const rank = { viewer: 1, editor: 2, owner: 3 };
  const membership = memberships.find(m => m.userId === actorId && m.channelId === channelId && m.active);
  requireThat(membership && rank[membership.role] >= rank[requiredRole], 'FORBIDDEN',
    'Channel access denied');
  return membership;
}

export function assertDestination({ channelId, account, platform }) {
  requireThat(account && account.channelId === channelId && account.platform === platform && account.active,
    'DESTINATION_MISMATCH', 'Destination is not active in this channel');
}

/** AES-256-GCM envelope; master key must be injected by server configuration. */
export function encryptCredential(plaintext, key, context) {
  requireThat(Buffer.isBuffer(key) && key.length === 32, 'INVALID_KEY', '32-byte encryption key required');
  requireThat(context?.channelId && context?.accountId, 'INVALID_CONTEXT', 'Credential context required');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(JSON.stringify([context.channelId, context.accountId])));
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return { version: 1, iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'),
    ciphertext: ciphertext.toString('base64') };
}

export function decryptCredential(envelope, key, context) {
  requireThat(envelope?.version === 1 && Buffer.isBuffer(key) && key.length === 32,
    'INVALID_ENVELOPE', 'Unsupported credential envelope');
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(envelope.iv, 'base64'));
  decipher.setAAD(Buffer.from(JSON.stringify([context.channelId, context.accountId])));
  decipher.setAuthTag(Buffer.from(envelope.tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(envelope.ciphertext, 'base64')), decipher.final()]).toString('utf8');
}
