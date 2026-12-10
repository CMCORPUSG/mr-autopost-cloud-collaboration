import type { Platform, PublicationState } from './integrations.d.ts';

/** All routes are same-origin and demo-only. POST requires HttpOnly session cookie and CSRF header. */
export interface SimulationItem {
  target: 'fb_reel' | 'fb_fotos' | 'ig_reel' | 'ig_carrusel';
  accountId: string;
  contentDigest: string; // lowercase SHA-256; never original media or filename
  components?: { order: number; digest: string }[]; // exactly ten for photos
}
export interface SimulationRequest {
  channelId: string;
  approved: true;
  consent: true;
  items: SimulationItem[];
}
export interface SimulationJob {
  index: number;
  target: SimulationItem['target'];
  state: PublicationState;
  idempotencyKey?: string; // HMAC from the server; never calculated by UI
  blockers: string[];
  duplicate: boolean;
  remoteAction: 'none';
}
export interface SimulationResponse {
  mode: 'simulation';
  remoteAction: 'none';
  estimatedAdditionalCost: 0;
  jobs: SimulationJob[];
}
export interface ChannelSummary {
  id: string;
  role: 'viewer' | 'editor' | 'owner';
  paused: boolean;
  accounts: { id: string; platform: Platform; oauthStatus: string }[];
}
export interface MetadataTransferSession {
  mode: 'simulation';
  sessionId: string;
  confirmedOffset: number;
  maxChunkBytes: number;
  transferState: 'metadata_only';
  remoteAction: 'none';
}
/** Transfer init/confirm record byte counts only; no body bytes or remote upload evidence. */
