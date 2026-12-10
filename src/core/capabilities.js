import { requireThat } from './errors.js';

export const Platforms = Object.freeze(['facebook', 'instagram', 'tiktok', 'youtube']);
export const Formats = Object.freeze(['reel', 'photos', 'short', 'community']);
export const Providers = Object.freeze(['gpt', 'claude', 'gemini', 'muse']);
const platformFormats = Object.freeze({ facebook: ['reel', 'photos'],
  instagram: ['reel', 'photos'], tiktok: ['reel', 'photos'], youtube: ['short', 'community'] });

/** Fail closed: no platform action or paid AI request is enabled by default. */
export const defaultCapabilities = Object.freeze(Object.fromEntries(Platforms.map(platform => [platform, {
  enabled: false,
  formats: {}
}])));

export function requireCapability(registry, platform, format, action) {
  requireThat(Platforms.includes(platform) && platformFormats[platform]?.includes(format), 'UNSUPPORTED_TARGET',
    'Unknown platform or format');
  const capability = registry[platform];
  const formatCapability = capability?.formats?.[format];
  requireThat(capability?.enabled && formatCapability?.[action] === true,
    'CAPABILITY_DISABLED', 'The platform action has not been verified and enabled');
  requireThat(formatCapability.verifiedApiVersion && formatCapability.verifiedAt,
    'CAPABILITY_UNVERIFIED', 'Official API version and verification date are required');
  if (action === 'schedule') requireThat(formatCapability.remoteScheduling === true,
    'CAPABILITY_DISABLED', 'Remote scheduling has not been verified');
  return formatCapability;
}

export function instagramContainerDeadline(createdAt, now = new Date(), marginHours = 4) {
  const created = new Date(createdAt).getTime();
  requireThat(Number.isFinite(created), 'INVALID_DATE', 'Container creation time is invalid');
  requireThat(now.getTime() >= created, 'INVALID_DATE', 'Container creation is in the future');
  const deadline = created + Math.min(20, 24 - marginHours) * 3600000;
  return { deadline: new Date(deadline).toISOString(), safe: now.getTime() < deadline };
}

export function requireCaptionLanguages(format, captions) {
  if (format !== 'short') return;
  requireThat(captions?.es === 'confirmed' && captions?.en === 'confirmed',
    'CAPTIONS_REQUIRED', 'Spanish and English captions must be confirmed before public release');
}
