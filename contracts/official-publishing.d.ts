/** Official write path used by the existing Cronograma. No platform credentials or media bytes in JSON. */
export type OfficialPlatform = 'youtube';
export type OfficialFormat = 'video' | 'short';
export type OfficialPublicationState =
  | 'approved' | 'transfer_uncertain' | 'transferred' | 'captions_verified'
  | 'schedule_uncertain' | 'remote_scheduled' | 'published_confirmed' | 'action_required';

export interface OfficialApprovalRow {
  network: OfficialPlatform;
  format: OfficialFormat;
  accountId: string;                 // verified official channel id, never a display name
  storageChannelId: string;          // encrypted vault routing key; checked against brand membership
  contentDigest: string;             // SHA-256 of the original media bytes
  mediaBytes: number;
  mimeType: 'video/mp4';
  publishVisibility: 'public';      // user selected public visibility for scheduled release
  audienceMadeForKids: boolean;
  containsSyntheticMedia: boolean;
  title: string;                     // final approved copy, not original script
  description: string;
  scheduledFor: string;              // UTC ISO date, future by at least 15 minutes
}
export interface OfficialApprovalRequest {
  brandId: string;
  approved: true;
  rows: OfficialApprovalRow[];
}
export interface OfficialApprovalResult {
  batchId: string;
  publications: Array<{id:string;state:OfficialPublicationState;created:boolean}>;
}
export interface OfficialEvidence {
  source: 'official_api';
  remoteId: string;
  remoteStatus: 'transferred' | 'scheduled' | 'published';
  observedAt: string;
  scheduledFor?: string;
}
/** POST /api/v1/local/publishing/transfer/:id uses raw bytes and X-MR-Brand-ID,
 * X-MR-Media-Size and X-MR-Offset. A browser progress event is NOT remote evidence.
 * The endpoint requires same-origin loopback, CSRF and the owner's ephemeral secret. */
export interface OfficialTransferResult {
  state: 'transferred' | 'transfer_uncertain';
  remoteId?: string;
  resumeRequired?: boolean;
}
/** POST /api/v1/local/publishing/captions: two bounded base64 SRT tracks (ES+EN),
 * kept only in request memory; server derives OAuth token from encrypted vault. */
export interface OfficialCaptionsRequest {
  brandId: string;
  id: string;
  confirmed: true;
  tracks: {es:string;en:string};
}
/** GET availability is advisory. Approval rechecks brand, destination, scopes and OAuth. */
export interface OfficialAvailability {
  enabled: boolean;
  platforms: OfficialPlatform[];
}
