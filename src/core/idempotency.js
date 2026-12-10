import { createHmac } from 'node:crypto';
import { requireThat } from './errors.js';

/** The digest identifies bytes without retaining media or original text. */
export function publicationKey({ channelId, platform, accountId, format, contentDigest }, secret) {
  for (const value of [channelId, platform, accountId, format]) {
    requireThat(typeof value === 'string' && value.length > 0, 'INVALID_IDEMPOTENCY_INPUT',
      'A channel, platform, account and format are required');
  }
  requireThat(/^[a-f0-9]{64}$/i.test(contentDigest ?? ''), 'INVALID_DIGEST',
    'A SHA-256 content digest is required');
  requireThat(typeof secret === 'string' && secret.length >= 32, 'INVALID_SECRET',
    'An independent HMAC secret is required');
  return createHmac('sha256', secret).update(JSON.stringify([
    channelId, platform, accountId, format, contentDigest.toLowerCase()
  ])).digest('hex');
}
