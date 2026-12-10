import { createHash } from 'node:crypto';
import { defaultCapabilities } from '../core/capabilities.js';
import { ChannelAnalyzer } from './channel-analyzer.js';
import { CollaborativeBrain } from './collaborative-brain.js';
import { EditorialIntelligenceEngine } from './editorial-intelligence.js';
import { EditorialMemoryEngine } from './editorial-memory.js';
import { InternationalCalendar } from './international-calendar.js';
import { createRuntimeProfile, RetentionAndQuotaManager } from './runtime-policy.js';
import { WorkflowEngineBridge } from './workflow-bridge.js';

/**
 * MR AUTOPOST CLOUD — Single Lightweight Neutral Editorial Pilot (Phase 10)
 *
 * Uses a neutral test channel ("pilot-channel-01"), 1 short script, 1 small video
 * metadata manifest, 1 cover, valid SRT ES/EN, and 1 carousel of 10 image digests.
 * Executes completely in simulation with ZERO real credentials, ZERO real AI credits,
 * and ZERO remote publications.
 */

function digestOf(label) {
  return createHash('sha256').update(label, 'utf8').digest('hex');
}

export async function runLightweightEditorialPilot({ now = new Date('2026-12-08T15:00:00.000Z') } = {}) {
  let currentNow = now;
  const nowFn = () => currentNow;

  const channelId = 'pilot-channel-01';
  const brain = new CollaborativeBrain({ director: 'gemini', nowFn }); // 0 providers connected -> deterministic mode
  const analyzer = new ChannelAnalyzer({ instanceId: 'pilot-local-01', nowFn });
  analyzer.registerChannel({
    channelId,
    operatorTimezone: 'America/Lima',
    configuredTargetMarkets: ['US', 'MX', 'PE'],
    defaultTopicCountry: 'US',
    primaryLanguage: 'es'
  });

  const memory = new EditorialMemoryEngine({ instanceId: 'pilot-local-01', brain, nowFn });
  const calendar = new InternationalCalendar({ nowFn });
  const editorial = new EditorialIntelligenceEngine({ brain, calendar, nowFn });

  // Step 1: Script first (mandatory)
  const dossier = editorial.createDossier({
    channelId,
    theme: 'Innovación energética sostenible',
    focus: 'Cómo las microrredes solares reducen pérdidas eléctricas en comunidades modernas.',
    objective: 'Educar a la audiencia con un resumen claro y verificable.',
    language: 'es',
    scriptText: [
      'Las microrredes solares permiten generar y distribuir energía limpia cerca del punto de consumo.',
      'En lugar de depender de largas líneas de transmisión, combinan paneles solares, almacenamiento inteligente y control digital.',
      'En países como Estados Unidos, México y Perú, estos sistemas mejoran la resiliencia ante cortes eléctricos y reducen pérdidas técnicas.'
    ].join('\n\n'),
    defaultSelectedPlatforms: ['facebook', 'instagram', 'youtube', 'tiktok']
  });

  // Step 2: Attach 1 small video + cover + SRT ES/EN + 1 carousel of 10 images
  const srtEs = '1\n00:00:00,000 --> 00:00:03,500\nLas microrredes solares transforman la energía local.\n\n2\n00:00:03,600 --> 00:00:07,000\nReducen pérdidas y mejoran la estabilidad.\n';
  const srtEn = '1\n00:00:00,000 --> 00:00:03,500\nSolar microgrids transform local energy delivery.\n\n2\n00:00:03,600 --> 00:00:07,000\nThey cut losses and improve grid resilience.\n';

  editorial.attachVideos(dossier.dossierId, [
    {
      pieceId: 'pilot-video-01',
      label: 'Clip principal microrredes',
      format: 'reel',
      contentDigest: digestOf('pilot-video-01-bytes'),
      byteCount: 12 * 1024 * 1024,
      durationSeconds: 42,
      coverDigest: digestOf('pilot-cover-01-bytes'),
      srtEsText: srtEs,
      srtEnText: srtEn,
      selectedPlatforms: ['facebook', 'instagram', 'youtube', 'tiktok']
    }
  ]);

  const tenImages = Array.from({ length: 10 }, (_, i) => digestOf(`pilot-slide-${i + 1}`));
  editorial.attachCarousels(dossier.dossierId, [
    {
      pieceId: 'pilot-carousel-01',
      label: 'Carrusel educativo 10 láminas',
      imageDigests: tenImages,
      selectedPlatforms: ['facebook', 'instagram']
    }
  ]);

  // Step 3: Generate editorial proposals (0 AI credits)
  const proposals = await editorial.generateEditorialProposals(dossier.dossierId, {
    useAi: false,
    targetDate: '2026-12-10',
    targetMarkets: ['US', 'MX', 'PE'],
    marketTimezone: 'America/New_York',
    operatorTimezone: 'America/Lima'
  });

  // Step 4: Connect to existing MR Workflow Engine (capabilities remain fail-closed / simulation)
  const bridge = new WorkflowEngineBridge({
    capabilities: defaultCapabilities,
    idempotencySecret: 'pilot-only-local-secret-32-bytes!!',
    channelAnalyzer: analyzer,
    editorialMemory: memory,
    nowFn
  });

  const actorId = 'pilot-owner';
  const memberships = [{ userId: actorId, channelId, role: 'owner', active: true }];
  const accounts = [
    { id: 'sim-fb', channelId, platform: 'facebook', remoteId: 'SIM-FB-1', verifiedRemoteId: null, oauthStatus: 'missing', active: true },
    { id: 'sim-ig', channelId, platform: 'instagram', remoteId: 'SIM-IG-1', verifiedRemoteId: null, oauthStatus: 'missing', active: true },
    { id: 'sim-yt', channelId, platform: 'youtube', remoteId: 'SIM-YT-1', verifiedRemoteId: null, oauthStatus: 'missing', active: true },
    { id: 'sim-tt', channelId, platform: 'tiktok', remoteId: 'SIM-TT-1', verifiedRemoteId: null, oauthStatus: 'missing', active: true }
  ];

  const batchResult = bridge.approveAndPrepareBatch({
    actorId,
    memberships,
    channelId,
    approved: true,
    consent: true,
    accounts,
    proposals: proposals.pieceProposals
  });

  // Step 5: Verify LOCAL profile + 24h retention cleanup lifecycle
  const profile = createRuntimeProfile({
    profile: 'LOCAL',
    instanceId: 'pilot-local-01',
    defaultRetentionHours: 24
  });
  const retention = new RetentionAndQuotaManager({ profileConfig: profile, nowFn });
  const tempFile = retention.registerManagedTempFile({
    channelId,
    batchId: dossier.dossierId,
    byteCount: 12 * 1024 * 1024,
    dependentDestinations: [{ platform: 'facebook', status: 'published_confirmed' }],
    retentionHours: 24
  });
  currentNow = new Date(now.getTime() + 25 * 3600_000);
  const cleanup = retention.evaluateRetentionCleanup();

  return {
    mode: 'simulation_pilot',
    channelId,
    dossierId: dossier.dossierId,
    aiTokensConsumed: proposals.aiTokensConsumed + batchResult.aiTokensConsumed,
    estimatedAdditionalCost: 0,
    proposals,
    batchResult,
    retentionCleanup: { registeredId: tempFile.opaqueFileId, deletedIds: cleanup.deletedIds }
  };
}
