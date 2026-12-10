import { defaultCapabilities, Platforms } from '../../core/capabilities.js';
import { requireThat } from '../../core/errors.js';

/** Rows from capability_verifications become the exact registry consumed by requireCapability. */
export function loadCapabilities(rows) {
  const registry = structuredClone(defaultCapabilities);
  for (const row of rows) {
    const platform = row.platform;
    requireThat(Platforms.includes(platform) && row.format && row.action,
      'INVALID_CAPABILITY_ROW', 'Unknown platform, format or action');
    const item = registry[platform];
    const transfer = row.transfer_method ?? 'manual';
    requireThat(['manual', 'direct', 'bounded_stream'].includes(transfer),
      'INVALID_CAPABILITY_ROW', 'Unknown transfer method');
    const format = item.formats[row.format] ??= {
      transfer, remoteScheduling: Boolean(row.remote_scheduling),
      localCronPublishing: Boolean(row.local_cron_publishing),
      verifiedApiVersion: null, verifiedAt: null
    };
    requireThat(format.transfer === transfer && format.remoteScheduling === Boolean(row.remote_scheduling) &&
      format.localCronPublishing === Boolean(row.local_cron_publishing),
    'CAPABILITY_CONFLICT', 'Rows disagree on format settings');
    format[row.action] = Boolean(row.enabled);
    if (row.enabled) {
      requireThat(row.api_version && row.verified_at && row.source_url,
        'CAPABILITY_UNVERIFIED', 'Enabled capability requires version, date and official source');
      item.enabled = true;
      format.verifiedApiVersion = row.api_version;
      format.verifiedAt = new Date(row.verified_at).toISOString();
    }
  }
  return registry;
}
