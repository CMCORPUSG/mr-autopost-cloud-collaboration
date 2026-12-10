/** Public contracts only. Implementations must use verified official APIs. */
export type Platform = 'facebook' | 'instagram' | 'tiktok' | 'youtube';
export type Format = 'reel' | 'photos' | 'short' | 'community';
export type AiProvider = 'gpt' | 'claude' | 'gemini' | 'muse';
export type PublicationState = 'prepared' | 'awaiting_transfer' | 'transferred' |
  'remote_scheduled' | 'publication_pending' | 'published_confirmed' |
  'action_required' | 'blocked' | 'error';
/** remote_scheduled is reserved for an official native schedule confirmation. */

export interface Destination {
  channelId: string;
  accountId: string;
  platform: Platform;
  remoteAccountId: string;
}

export interface MediaManifest {
  /** SHA-256 from browser bytes; only HMAC-derived key persists server-side. */
  contentDigest: string;
  mediaType: string;
  byteCount: number;
  /** Original files and source text are never accepted in metadata requests. */
  captions?: { es: 'missing' | 'selected' | 'confirmed'; en: 'missing' | 'selected' | 'confirmed' };
}

export interface RemoteEvidence {
  source: 'official_api';
  remoteId: string;
  remoteStatus: 'transferred' | 'scheduled' | 'pending' | 'published' | 'absent';
  observedAt: string;
  scheduledFor?: string;
}

export interface PlatformAdapter {
  readonly platform: Platform;
  /** Returns a short-lived official upload target if verified for this format. No permanent token to browser. */
  requestTransfer(destination: Destination, format: Format, manifest: MediaManifest): Promise<
    { kind: 'direct'; url: string; expiresAt: string; allowedHeaders: string[] } |
    { kind: 'bounded_stream'; maxBytes: number } |
    { kind: 'manual'; reason: string }>;
  reconcile(destination: Destination, idempotencyKey: string, remoteId?: string): Promise<RemoteEvidence | null>;
  schedule(destination: Destination, remoteId: string, at: string): Promise<RemoteEvidence>;
  publish(destination: Destination, remoteId: string): Promise<RemoteEvidence>;
  revoke(destination: Destination): Promise<void>;
}

export interface AiProposal {
  title: string;
  description: string;
  hashtags: string[];
  sourceRefs: string[];
  uncertainty: string[];
  estimatedCost: number;
}

export interface AiAdapter {
  readonly provider: AiProvider;
  /** Must be disabled when authorization or spend limit is absent. */
  propose(input: { channelId: string; format: Format; redactedBrief: string;
    maxOutputTokens: number; maxAdditionalCost: number }): Promise<AiProposal>;
}
