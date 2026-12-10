import type { AiProposal, Destination, MediaManifest, RemoteEvidence } from './integrations.d.ts';

/** Gemini phase: interfaces only; all implementations disabled until separate review. */
export interface GeminiProposalRequest {
  channelId: string;
  redactedBrief: string;
  sourceDigest: string;
  maxOutputTokens: number;
  maxAdditionalCost: number; // zero means no provider request
  consentId: string;
}
export interface GeminiProposalResult extends AiProposal {
  provider: 'gemini';
  modelVersion: string;
  sourceDigest: string;
  humanApproved: false;
}
export interface YoutubeShortsDraft {
  destination: Destination;
  media: MediaManifest;
  privacyStatus: 'private';
  captions: { es: 'confirmed'; en: 'confirmed' };
  proposedPublishAt?: string;
}
export interface YoutubeShortsAdapter {
  requestOfficialResumableSession(draft: YoutubeShortsDraft): Promise<
    { kind: 'direct'; expiresAt: string; allowedHeaders: string[] } |
    { kind: 'manual'; reason: string }>;
  reconcile(destination: Destination, remoteId: string): Promise<RemoteEvidence | null>;
}
/** Metrics are scoped to channel + account + remote ID and carry an observation time. */
export interface MetricObservation {
  channelId: string;
  accountId: string;
  remoteId: string;
  metric: string;
  value: number;
  observedAt: string;
  source: 'official_api';
}
