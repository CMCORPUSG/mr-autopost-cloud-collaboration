import { requireThat } from './errors.js';
import { Platforms, Providers } from './capabilities.js';

export function registerPlatformAdapter(adapter, registry) {
  requireThat(Platforms.includes(adapter?.platform), 'INVALID_ADAPTER', 'Unknown platform');
  requireThat(registry[adapter.platform]?.enabled === true, 'CAPABILITY_DISABLED',
    'Platform must be verified before registering an adapter');
  for (const method of ['requestTransfer', 'reconcile', 'schedule', 'publish', 'revoke']) {
    requireThat(typeof adapter[method] === 'function', 'INVALID_ADAPTER', `Missing ${method}`);
  }
  return adapter;
}

export function registerAiAdapter(adapter, { authorized, maxAdditionalCost = 0 }) {
  requireThat(Providers.includes(adapter?.provider) && typeof adapter.propose === 'function',
    'INVALID_ADAPTER', 'Unknown AI provider');
  requireThat(authorized === true && maxAdditionalCost > 0, 'AI_DISABLED',
    'Paid AI access needs separate authorization and a positive budget');
  return adapter;
}
