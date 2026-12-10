import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { defaultCapabilities } from '../src/core/capabilities.js';
import { JobState } from '../src/core/queue.js';
import { State } from '../src/core/states.js';
import {
  EditorialIntelligenceEngine,
  InternationalCalendar,
  WorkflowEngineBridge,
  createRuntimeProfile,
  RetentionAndQuotaManager,
  validateSrtContent,
  runLightweightEditorialPilot
} from '../src/ai/index.js';

function sha(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

test('Fase 07: guion obligatorio primero, videos variables (0, 5, 7), carruseles estrictos de 10 imágenes (20 => 2x10) y SRT ES/EN', async () => {
  const calendar = new InternationalCalendar();
  const editorial = new EditorialIntelligenceEngine({ calendar });

  // Sin guion válido se rechaza
  assert.throws(() => editorial.createDossier({
    channelId: 'ch-ed', theme: 'Tecnología', scriptText: 'muy corto'
  }), (err) => err.code === 'SCRIPT_REQUIRED');

  const dossier = editorial.createDossier({
    channelId: 'ch-ed',
    theme: 'Arquitectura limpia en la nube',
    focus: 'Optimización de costos y velocidad sin servidores pesados.',
    objective: 'Explicar buenas prácticas a desarrolladores.',
    scriptText: 'La arquitectura ligera en la nube permite ejecutar aplicaciones web rápidas sin dependencias pesadas como Redis o contenedores innecesarios. Cada módulo mantiene contratos claros, aislamiento por canal y verificación continua.'
  });

  // Permite 0 videos inicialmente mientras están en producción
  const zeroAttach = editorial.attachVideos(dossier.dossierId, []);
  assert.equal(zeroAttach.videoCount, 0);

  // Recomendación de 20 láminas => 2 carruseles de exactamente 10 imágenes (nunca 1 de 20)
  const rec20 = editorial.recommendCarousels(dossier.dossierId, { desiredSlideCount: 20 });
  assert.equal(rec20.recommendedCarouselCount, 2);
  assert.equal(rec20.imagesPerCarousel, 10);
  assert.equal(rec20.carousels[0].slides.length, 10);
  assert.equal(rec20.carousels[1].slides.length, 10);

  // Recomendación de 0 carruseles permitida
  const rec0 = editorial.recommendCarousels(dossier.dossierId, { desiredSlideCount: 0 });
  assert.equal(rec0.recommendedCarouselCount, 0);

  // Rechaza carrusel con != 10 imágenes
  assert.throws(() => editorial.attachCarousels(dossier.dossierId, [
    { label: 'Inválido', imageDigests: [sha('1'), sha('2')] }
  ]), (err) => err.code === 'INVALID_CAROUSEL');

  // Adjunta 5 videos con combinaciones distintas de destinos por pieza (incluyendo ninguno/borrador)
  const validSrt = '1\n00:00:00,000 --> 00:00:02,000\nHola mundo.\n';
  assert.equal(validateSrtContent(validSrt).valid, true);
  assert.equal(validateSrtContent('texto sin tiempos').valid, false);

  editorial.attachVideos(dossier.dossierId, [
    { pieceId: 'v1', contentDigest: sha('v1'), selectedPlatforms: ['facebook', 'instagram'] },
    { pieceId: 'v2', contentDigest: sha('v2'), selectedPlatforms: ['youtube'], srtEsText: validSrt, srtEnText: validSrt },
    { pieceId: 'v3', contentDigest: sha('v3'), selectedPlatforms: ['youtube'] }, // Falta SRT ES/EN
    { pieceId: 'v4', contentDigest: sha('v4'), selectedPlatforms: ['tiktok'] },
    { pieceId: 'v5', contentDigest: sha('v5'), selectedPlatforms: [] } // Ninguna red (borrador)
  ]);

  const proposals = await editorial.generateEditorialProposals(dossier.dossierId, {
    useAi: false, targetDate: '2026-12-12', targetMarkets: ['US', 'PE']
  });

  assert.equal(proposals.aiTokensConsumed, 0);
  assert.equal(proposals.pieceProposals.length, 5);
  // v1 solo genera facebook e instagram, nunca youtube ni tiktok
  assert.deepEqual(Object.keys(proposals.pieceProposals[0].adaptations).sort(), ['facebook', 'instagram']);
  // v2 tiene SRT ES+EN confirmados para YouTube Shorts
  assert.equal(proposals.pieceProposals[1].adaptations.youtube.captionsReady, true);
  // v3 marca SRT faltantes para YouTube Shorts
  assert.equal(proposals.pieceProposals[2].adaptations.youtube.captionsReady, false);
  // v5 sin redes no genera ninguna adaptación
  assert.deepEqual(Object.keys(proposals.pieceProposals[4].adaptations), []);

  // Segunda llamada idéntica usa caché sin regenerar
  const cached = await editorial.generateEditorialProposals(dossier.dossierId, {
    useAi: false, targetDate: '2026-12-12', targetMarkets: ['US', 'PE']
  });
  assert.equal(cached.fromCache, true);
});

test('Fase 08: WorkflowEngineBridge reutiliza cola y estados existentes, rechaza destinos no seleccionados y cero IA en cron', () => {
  let now = new Date('2026-12-10T10:00:00.000Z');
  const capabilities = structuredClone(defaultCapabilities);
  capabilities.facebook = {
    enabled: true,
    formats: { reel: { publish: true, schedule: true, remoteScheduling: true, verifiedApiVersion: 'v21.0', verifiedAt: '2026-12-01' } }
  };

  const bridge = new WorkflowEngineBridge({
    capabilities,
    idempotencySecret: 'workflow-bridge-test-secret-32b!',
    maxConcurrentJobs: 1,
    nowFn: () => now
  });

  const memberships = [{ userId: 'u1', channelId: 'ch-1', role: 'owner', active: true }];
  const accounts = [
    { id: 'acc-fb', channelId: 'ch-1', platform: 'facebook', remoteId: 'FB-1', verifiedRemoteId: 'FB-1', oauthStatus: 'valid', active: true },
    { id: 'acc-ig', channelId: 'ch-1', platform: 'instagram', remoteId: 'IG-1', verifiedRemoteId: 'IG-1', oauthStatus: 'valid', active: true }
  ];

  const proposals = [
    { pieceId: 'p1', format: 'reel', contentDigest: sha('video-p1'), selectedPlatforms: ['facebook'], adaptations: { facebook: { format: 'reel' } } },
    { pieceId: 'p2', format: 'photos', contentDigest: sha('car-p2'), selectedPlatforms: ['instagram'], adaptations: { instagram: { format: 'photos' } } }
  ];

  // Backend rechaza destino no seleccionado por el propietario
  assert.throws(() => bridge.approveAndPrepareBatch({
    actorId: 'u1', memberships, channelId: 'ch-1', approved: true, consent: true, accounts,
    proposals: [proposals[0]], requestedTargets: ['tiktok']
  }), (err) => err.code === 'UNSELECTED_DESTINATION_REJECTED');

  const batch = bridge.approveAndPrepareBatch({
    actorId: 'u1', memberships, channelId: 'ch-1', approved: true, consent: true, accounts, proposals
  });

  assert.equal(batch.aiTokensConsumed, 0);
  assert.equal(batch.results[0].state, State.PREPARED);
  assert.equal(batch.results[0].requiresManualIntervention, false);
  // Carrusel IG siempre marcado como intervención manual oficial
  assert.equal(batch.results[1].state, State.ACTION_REQUIRED);
  assert.equal(batch.results[1].requiresManualIntervention, true);

  // Reenvío es idempotente (no duplica)
  const dup = bridge.approveAndPrepareBatch({
    actorId: 'u1', memberships, channelId: 'ch-1', approved: true, consent: true, accounts, proposals
  });
  assert.equal(dup.results[0].duplicate, true);

  // Cron tick arrienda trabajo debido sin consumir tokens IA
  const tick1 = bridge.runCronTick({ ttlSeconds: 60 });
  assert.equal(tick1.aiTokensConsumed, 0);
  assert.equal(tick1.leased.length, 1);
  assert.equal(tick1.leased[0].state, JobState.LEASED);

  // Expirar lease mueve a RECONCILE y requiere evidencia oficial para reencolar
  now = new Date(now.getTime() + 120_000);
  const tick2 = bridge.runCronTick();
  assert.equal(tick2.expired.length, 1);
  assert.equal(tick2.expired[0].state, JobState.RECONCILE);

  const requeued = bridge.reconcileExpiredJob(tick2.expired[0].id, {
    source: 'official_api', remoteStatus: 'absent', remoteId: 'none', observedAt: now.toISOString()
  });
  assert.equal(requeued.state, JobState.QUEUED);
});

test('Fase 09: retención configurable 24/48/72h, protección de fallidos con alerta sanitizada, cuotas y bloqueo multi-instancia', () => {
  let now = new Date('2026-12-10T00:00:00.000Z');

  // CLOUD sin confirmación escrita de política de video bloquea relevo temporal en hosting
  const cloudUnconfirmed = createRuntimeProfile({ profile: 'CLOUD', instanceId: 'cloud-host-1', hostingVideoPolicyConfirmed: false });
  const cloudMgr = new RetentionAndQuotaManager({ profileConfig: cloudUnconfirmed, nowFn: () => now });
  const blockedCheck = cloudMgr.estimateAndCheckTransferBudget({ fileBytes: 50 * 1024 * 1024, destinationCount: 2 });
  assert.equal(blockedCheck.allowed, false);
  assert.ok(blockedCheck.blockers.includes('HOSTING_VIDEO_POLICY_UNCONFIRMED'));

  // LOCAL permite gestión de copias temporales 24/48/72h sin tocar originales
  const localProfile = createRuntimeProfile({ profile: 'LOCAL', instanceId: 'local-win-1', localDataRoot: '<projectRoot>' });
  const mgr = new RetentionAndQuotaManager({ profileConfig: localProfile, nowFn: () => now });

  // Nunca permite registrar originales del usuario para borrado
  assert.throws(() => mgr.registerManagedTempFile({
    channelId: 'ch-1', batchId: 'b1', byteCount: 1024, dependentDestinations: [{ platform: 'facebook' }], isUserOriginal: true
  }), (err) => err.code === 'ORIGINAL_FILE_MUST_NOT_BE_MANAGED_TEMP');

  // Registra 3 archivos con 24h, 48h y 72h
  const f24 = mgr.registerManagedTempFile({
    channelId: 'ch-1', batchId: 'b1', byteCount: 10 * 1024 * 1024,
    dependentDestinations: [{ platform: 'facebook', status: 'published_confirmed' }],
    retentionHours: 24
  });
  const f48Failed = mgr.registerManagedTempFile({
    channelId: 'ch-1', batchId: 'b1', byteCount: 10 * 1024 * 1024,
    dependentDestinations: [
      { platform: 'facebook', status: 'published_confirmed' },
      { platform: 'youtube', status: 'error' }
    ],
    retentionHours: 48
  });
  const f72 = mgr.registerManagedTempFile({
    channelId: 'ch-1', batchId: 'b1', byteCount: 10 * 1024 * 1024,
    dependentDestinations: [{ platform: 'instagram', status: 'published_confirmed' }],
    retentionHours: 72
  });

  // A las 25h: solo f24 se elimina; f48 y f72 siguen vigentes
  now = new Date('2026-12-11T01:00:00.000Z');
  const c1 = mgr.evaluateRetentionCleanup();
  assert.deepEqual(c1.deletedIds, [f24.opaqueFileId]);
  assert.equal(c1.exceptionalAlerts.length, 0);

  // A las 49h: f48Failed NO se elimina en silencio porque YouTube falló -> alerta sanitizada
  now = new Date('2026-12-12T01:00:00.000Z');
  const c2 = mgr.evaluateRetentionCleanup();
  assert.equal(c2.deletedIds.length, 0);
  assert.equal(c2.exceptionalAlerts.length, 1);
  assert.equal(c2.exceptionalAlerts[0].opaqueFileId, f48Failed.opaqueFileId);
  assert.equal(c2.exceptionalAlerts[0].sanitized, true);

  // Resolución explícita del propietario descarta el archivo fallido
  const resolved = mgr.resolveExceptionalFile(f48Failed.opaqueFileId, { action: 'discard', approvedBy: 'owner-1' });
  assert.equal(resolved.deleted, true);

  // A las 73h: f72 confirmado se elimina limpiamente
  now = new Date('2026-12-13T01:00:00.000Z');
  const c3 = mgr.evaluateRetentionCleanup();
  assert.deepEqual(c3.deletedIds, [f72.opaqueFileId]);
  assert.equal(c3.diskUsedBytes, 0);

  // Responsable único activo entre dos instalaciones independientes
  mgr.claimPublisherResponsibility({ channelId: 'shared-ch', platform: 'youtube', remoteAccountId: 'YT-99', instanceId: 'inst-private' });
  assert.throws(() => mgr.claimPublisherResponsibility({
    channelId: 'shared-ch', platform: 'youtube', remoteAccountId: 'YT-99', instanceId: 'inst-partner'
  }), (err) => err.code === 'CONCURRENT_PUBLISHER_LOCKED');
});

test('Fase 10: ejemplo piloto editorial ligero neutro (sin credenciales ni créditos reales)', async () => {
  const pilot = await runLightweightEditorialPilot();
  assert.equal(pilot.mode, 'simulation_pilot');
  assert.equal(pilot.channelId, 'pilot-channel-01');
  assert.equal(pilot.aiTokensConsumed, 0);
  assert.equal(pilot.estimatedAdditionalCost, 0);
  assert.equal(pilot.proposals.pieceProposals.length, 2); // 1 video + 1 carrusel de 10 imágenes
  assert.equal(pilot.batchResult.results.length, 6); // 4 redes del video + 2 redes del carrusel
  assert.equal(pilot.retentionCleanup.deletedIds.length, 1);
});
