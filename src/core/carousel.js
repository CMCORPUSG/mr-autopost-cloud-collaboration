import { createHash } from 'node:crypto';
import { requireThat } from './errors.js';
export { CAROUSEL_PLATFORM_LIMITS, evaluateCarouselTargets } from './connection-model.js';

export function carouselDigest(digests) {
  requireThat(Array.isArray(digests) && digests.length === 10 &&
    digests.every(digest => /^[a-f0-9]{64}$/.test(digest)),
  'INVALID_CAROUSEL', 'Exactly ten ordered lowercase SHA-256 digests are required');
  const payload = `mr-autopost:carousel:v1\n${digests.length}\n${digests.join('\n')}`;
  return createHash('sha256').update(payload, 'utf8').digest('hex');
}

export function carouselDigestFlexible(digests, { min = 2, max = 35 } = {}) {
  requireThat(Array.isArray(digests) && digests.length >= min && digests.length <= max &&
    digests.every(digest => /^[a-f0-9]{64}$/.test(digest)),
  'INVALID_CAROUSEL', `Between ${min} and ${max} ordered lowercase SHA-256 digests are required`);
  const payload = `mr-autopost:carousel:v2\n${digests.length}\n${digests.join('\n')}`;
  return createHash('sha256').update(payload, 'utf8').digest('hex');
}
