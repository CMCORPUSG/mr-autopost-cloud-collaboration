// TypeScript contract for future modular automation & bot integrations — MR AUTOPOST CLOUD
// No external bots are active by default. All adapters must strictly respect platform terms,
// owner authorization, channel/user isolation, and security boundaries.

export type ExecutionTier =
  | 'official_api'
  | 'official_connector'
  | 'permitted_automation'
  | 'human_intervention';

export type AutomationJobState =
  | 'queued'
  | 'prevalidated'
  | 'authorized'
  | 'running'
  | 'paused'
  | 'awaiting_verification'
  | 'verified'
  | 'failed'
  | 'cancelled';

export type ProhibitedCapability =
  | 'captcha_bypass'
  | 'anti_bot_evasion'
  | 'cookie_extraction'
  | 'session_theft'
  | 'credential_harvesting'
  | 'arbitrary_fs_read'
  | 'billing_activation';

export interface AutomationAdapterContract {
  adapterId: string;
  name?: string;
  tier: ExecutionTier;
  capabilities?: string[];
  allowedActions?: string[];
  maxRetries?: number;
  requiresExplicitOwnerAuth: true;
}

export interface AutomationJob {
  operationId: string;
  channelId: string;
  userId: string;
  adapterId: string | null;
  tier: ExecutionTier;
  priorityRank: number;
  action: string;
  payloadSummary: string[];
  state: AutomationJobState;
  attempts: number;
  maxRetries: number;
  evidence: Array<Record<string, unknown>>;
  verification: { verified: boolean; detail: string | null; verifiedAt: string } | null;
  pauseRequested: boolean;
  cancelRequested: boolean;
  createdAt: string;
  updatedAt: string;
}
