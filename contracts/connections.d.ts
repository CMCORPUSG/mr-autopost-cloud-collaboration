// Unified Connection & Monitoring Contract for Muse AI and Backend Parity
// Version: 1.0 (Antigravity Functional Closure)

export type ConnectionState =
  | 'NOT_CONFIGURED'
  | 'VERIFYING'
  | 'CONNECTED'
  | 'EXPIRING'
  | 'INSUFFICIENT_PERMISSIONS'
  | 'EXPIRED'
  | 'DISCONNECTED'
  | 'PROVIDER_UNAVAILABLE'
  | 'RATE_LIMITED'
  | 'ERROR';

export type LedColor = 'green' | 'red' | 'yellow' | 'blue' | 'gray';
export type PowerState = 'ON' | 'OFF' | 'STANDBY';
export type MonitorIntervalMinutes = 1 | 5 | 10 | 15 | 30 | 0; // 0 = manual

export interface ConnectionLed {
  color: LedColor;
  animated: boolean;
  power: PowerState;
  label: string;
}

export interface ConnectionCapabilities {
  auth: 'none' | 'oauth' | 'token' | 'api_key' | 'pending_official_docs';
  read: 'available' | 'unavailable' | 'unknown';
  permissions: 'verified' | 'partial' | 'missing' | 'unknown';
  stats: 'available' | 'unavailable' | 'unknown' | 'not_applicable';
  publish: 'available' | 'unavailable' | 'blocked_policy' | 'pending_approval' | 'unknown' | 'not_applicable';
  refresh: 'automatic_oauth' | 'manual_reauth' | 'api_key_static' | 'unsupported';
  inference: 'available' | 'model_untested' | 'unavailable' | 'not_applicable';
}

export interface ConnectionAccountRef {
  id: string;
  name: string;
  type?: string;
}

export interface ConnectionHistoryEntry {
  at: string; // UTC ISO 8601
  action: string;
  state: ConnectionState;
  detail: string;
}

export interface ConnectionSnapshot {
  channelId: string;
  provider: 'facebook' | 'instagram' | 'youtube' | 'tiktok' | 'gemini' | 'gpt' | 'claude' | 'muse';
  category: 'social' | 'ai';
  displayName: string;
  accountId: string | null;
  accountName: string | null;
  accounts: ConnectionAccountRef[];
  state: ConnectionState;
  power: PowerState;
  led: ConnectionLed;
  authMode: 'none' | 'oauth' | 'token' | 'api_key';
  tokenType: string | null;
  saved: boolean;
  connectedAt: string | null; // UTC ISO 8601
  lastCheckedAt: string | null; // UTC ISO 8601
  lastSuccessAt: string | null; // UTC ISO 8601
  elapsedSinceSuccessMs: number | null;
  nextCheckAt: string | null; // UTC ISO 8601
  expiresAt: string | null; // UTC ISO 8601 or null (render as N/D)
  tokenStatus: string;
  remainingMs: number | null;
  permissionsGranted: string[] | null;
  permissionsMissing: string[] | null;
  capabilities: ConnectionCapabilities;
  models: string[];
  testedModel: string | null;
  lastError: { code: string; message: string } | null;
  monitoringSuspended: boolean;
  retryAfterAt: string | null;
  pendingExternalApproval: boolean;
  pendingReason: string | null;
  history: ConnectionHistoryEntry[];
}

export type AlertIncidentType =
  | 'TOKEN_EXPIRING'
  | 'TOKEN_EXPIRED'
  | 'INSUFFICIENT_PERMISSIONS'
  | 'PERMISSIONS_REVOKED'
  | 'INTERNET_LOST'
  | 'PROVIDER_UNAVAILABLE'
  | 'QUOTA_EXHAUSTED'
  | 'ACCOUNT_DISCONNECTED'
  | 'PUBLISH_UNAVAILABLE'
  | 'CONNECTION_RESTORED';

export interface ConnectionAlert {
  id: string;
  channelId: string;
  provider: string;
  accountId: string | null;
  incidentType: AlertIncidentType;
  severity: 'error' | 'warn' | 'ok' | 'info';
  status: 'active' | 'resolved';
  message: string;
  firstSeenAt: string;
  lastSeenAt: string;
  resolvedAt: string | null;
  occurrences: number;
}

export interface MonitorConfig {
  intervalMinutes: MonitorIntervalMinutes;
  running: boolean;
  lastSweepAt: string | null;
  nextSweepAt: string | null;
  serverTimeUtc: string;
}

export interface ConnectionsOverviewResponse {
  channelId: string;
  officialMode: boolean;
  persistentVault: boolean;
  serverTimeUtc: string;
  monitor: MonitorConfig;
  connections: ConnectionSnapshot[];
  alerts: ConnectionAlert[];
}

export interface OfficialDestinationContract {
  readonly version: 'v2';
  readonly bindingId: string | null;
  readonly brandId: string;
  readonly platform: 'facebook' | 'instagram' | 'youtube' | 'tiktok';
  readonly officialAccountId: string;
  readonly credentialRef: string;
  readonly grantFingerprint: string | null;
  readonly authorizedScopes: readonly string[];
  readonly publishAuthorized: boolean;
  readonly expiresAt: string | null;
  readonly capturedAt: string;
  readonly contractDigest: string;
  readonly signature: string | null;
}
