import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomBytes, randomUUID, timingSafeEqual, createHash } from 'node:crypto';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SimulationService, errorStatus } from './simulation-service.js';
import { AiHttpController } from './ai-http-controller.js';
import { uploadYoutubeCaptions } from './youtube-captions.js';
import { createLocalAiSession } from './local-ai-session.js';
import { createChatGptLocalOAuth } from './chatgpt-local-oauth.js';
import { createChannelProfiles } from './channel-profiles.js';
import { createGoogleLocalOAuth } from './local-google-oauth.js';
import { vaultFromEnvironment } from './local-credential-vault.js';
import { createLocalAccountStore } from './local-account-store.js';
import { verifyLocalAccount } from './local-account-check.js';
import { evaluateWorkflowReadiness, createZernioReadinessRefresh, createNativeReadinessRefresh } from './workflow-readiness.js';
import { readYoutubeScheduleContext } from './youtube-schedule-context.js';
import { readYoutubeEditorialResearch } from './youtube-editorial-research.js';
import { createConnectionMonitor } from './connection-monitor.js';
import { createBrandChannelManager } from './brand-channel-manager.js';
import { runLightweightEditorialPilot } from '../ai/index.js';
import { createYoutubePublisher } from './youtube-publisher.js';
import { createFacebookPublisher } from './facebook-publisher.js';
import { createZernioPublisher } from './zernio-publisher.js';
import { createHybridOrchestrator } from './hybrid-orchestrator.js';
import { createOfficialPublishing } from './official-publishing.js';
import { OfficialPublishingStore } from '../persistence/mysql/official-publishing-store.js';
import { createOwnerApprovalAuth } from './owner-approval-auth.js';
import { createLocalAgentManager, createEditorialConsensusEngine, createEditorialBatchQueue, createMuseMcpConnector, createCloudflareTunnelManager, createCollectiveOrchestrator } from '../ai/local-agents/index.js';
import { isIsolatedInstall } from '../ai/local-agents/binary-detector.js';
import { recognizePieceMedia, computePlatformCompatibility } from '../ai/local-agents/media-recognizer.js';
import { redactErrorObject, redactSecrets } from '../core/redaction.js';

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../web');
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2',
  '.json': 'application/json; charset=utf-8' };
const demoChannels = ['demo', ...Array.from({ length: 9 }, (_, i) => `canal-${i + 2}`)];
const demoPrincipal = { id: 'demo-user', demoAdmin: true, memberships:
  demoChannels.map(channelId => ({ userId: 'demo-user', channelId, role: 'owner', active: true })) };
const accounts = [
  { id: 'sim-fb-demo', channelId: 'demo', platform: 'facebook', remoteId: 'SIM-PAGE-0001',
    verifiedRemoteId: null, oauthStatus: 'missing', active: true },
  { id: 'sim-ig-demo', channelId: 'demo', platform: 'instagram', remoteId: 'SIM-IG-0001',
    verifiedRemoteId: null, oauthStatus: 'missing', active: true }
];

const json = (res, status, value, extra = {}) => {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store', ...extra });
  res.end(JSON.stringify(value));
};

function cookie(req, name) {
  return (req.headers.cookie ?? '').split(';').map(x => x.trim()).find(x => x.startsWith(`${name}=`))?.slice(name.length + 1);
}

function sameToken(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const left = Buffer.from(a), right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

async function readJson(req, limit=65536) {
  if (req.headers['content-type'] !== 'application/json') throw Object.assign(new Error('JSON only'), { status: 415 });
  let bytes = 0;
  const chunks = [];
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > limit) throw Object.assign(new Error('Request too large'), { status: 413 });
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw Object.assign(new Error('Invalid JSON'), { status: 400 }); }
}

function resolvePersistentHybridSecret(explicitSecret, vault) {
  if (typeof explicitSecret === 'string' && /^[a-f0-9]{64}$/i.test(explicitSecret)) return explicitSecret.toLowerCase();
  if (typeof process.env.MR_PUBLISH_HMAC_KEY === 'string' && /^[a-f0-9]{64}$/i.test(process.env.MR_PUBLISH_HMAC_KEY)) {
    return process.env.MR_PUBLISH_HMAC_KEY.toLowerCase();
  }
  if (vault?.get && vault?.set) {
    const existing = vault.get('hybrid:idempotency-secret:v1');
    if (typeof existing === 'string' && /^[a-f0-9]{64}$/i.test(existing)) return existing.toLowerCase();
    const generated = randomBytes(32).toString('hex');
    vault.set('hybrid:idempotency-secret:v1', generated);
    return generated;
  }
  return randomBytes(32).toString('hex');
}

export function createSimulationHttpServer({ service = new SimulationService({ accounts }), aiController = new AiHttpController(), demoOnly = false, localAccountCheck = false, localCaptionUpload = false, accountFetch = globalThis.fetch, credentialVault = null, autoStartMonitor = false, officialPublishing = null, ownerSecret = null, idempotencySecret = null, ownerApprovalPath = undefined, localAgentManager = null, youtubeResearch = null, autoStartMuseConnector = false, museConnectorPort = null, cloudflareOptions = null } = {}) {
  if (demoOnly !== true) throw new Error('DEMO_ONLY_EXPLICIT_FLAG_REQUIRED');
  if (aiController.allowNetworkAi || aiController.aiStore) throw new Error('LIVE_AI_NOT_ALLOWED_IN_DEMO');
  const sessions = new Map();
  if (officialPublishing && (typeof ownerSecret !== 'string' || ownerSecret.length < 32 || !localAccountCheck || !credentialVault))
    throw new Error('PUBLISHER_AUTH_CONFIGURATION_REQUIRED');
  const vaultPrimaryPath = credentialVault?.file ?? credentialVault?.getHealth?.()?.primary?.path ?? null;
  const resolvedApprovalPath = ownerApprovalPath !== undefined
    ? ownerApprovalPath
    : (process.env.MR_OWNER_APPROVAL_PATH || (vaultPrimaryPath ? join(dirname(vaultPrimaryPath), 'owner-approval.json') : null));
  const ownerApprovalAuth = localAccountCheck
    ? createOwnerApprovalAuth({ approvalPath: resolvedApprovalPath })
    : null;
  const oauthResults=new Map();
  const chatgptOAuth=localAccountCheck&&credentialVault?createChatGptLocalOAuth({vault:credentialVault,fetchImpl:accountFetch,sessionActive:id=>sessions.get(id)?.expires>Date.now()}):null;
  const googleOAuth=localAccountCheck&&credentialVault?createGoogleLocalOAuth({vault:credentialVault,fetchImpl:accountFetch,sessionActive:id=>sessions.get(id)?.expires>Date.now()}):null;
  const persistentAi=localAccountCheck&&credentialVault?createLocalAiSession({fetchImpl:accountFetch,vault:credentialVault}):null;
  const persistentAccounts=localAccountCheck&&credentialVault?createLocalAccountStore({fetchImpl:accountFetch,vault:credentialVault}):null;
  const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  const isolatedInstall = isIsolatedInstall(projectRoot, process.env);
  const agentDataDir = process.env.MR_AGENTS_DATA_DIR
    || (isolatedInstall ? join(projectRoot, '.runtime', 'local-agents') : null);
  const agentManager = localAgentManager || (localAccountCheck
    ? createLocalAgentManager({
        projectRoot,
        dataDir: agentDataDir,
        strictSessionIsolation: isolatedInstall,
        vault: credentialVault,
        chatgptOAuth
      })
    : null);
  const resolvedYoutubeResearch = youtubeResearch ?? (async ({channelId,analysis,signal})=>{
    const selected=brandManager?.resolveBrandAccount(channelId,'youtube');
    const member=selected?.account;
    if(selected?.status!=='resolved'||!member||!credentialVault)throw Object.assign(new Error('YOUTUBE_RESEARCH_ACCOUNT_REQUIRED'),{code:'YOUTUBE_RESEARCH_ACCOUNT_REQUIRED'});
    const row=credentialVault.get(member.credentialRef??('social:'+member.storageChannelId+':youtube'));
    const research=await readYoutubeEditorialResearch({row,accountId:member.remoteId,analysis,fetchImpl:accountFetch,signal});
    // Same selected brand only; no credential references, tokens or private account data.
    const brand=brandManager.getBrand(channelId);
    const officialChannelMetrics=(brand?.accounts??[]).filter(a=>a.isSelectedDestination===true).map(a=>({
      platform:a.platform,followers:Number.isFinite(a.followers)?a.followers:null,
      posts:Number.isFinite(a.posts)?a.posts:null,views:Number.isFinite(a.views)?a.views:null,
      lastSyncedAt:a.lastSyncedAt??null,
      growth:a.growth?{delta:a.growth.delta,percent:a.growth.percent,since:a.growth.since,until:a.growth.until}:null,
      history:(a.history??[]).slice(-30).map(h=>({at:h.at,followers:h.followers??null,posts:h.posts??null,views:h.views??null}))
    }));
    return {...research,officialChannelMetrics,metricsPolicy:'Datos oficiales observados, no cifras estimadas. null = dato no disponible. Vistas y seguidores pueden tener definiciones distintas por plataforma.'};
  });
  const consensusEngine = agentManager
    ? createEditorialConsensusEngine({ agentManager, researchYoutube: resolvedYoutubeResearch })
    : null;
  let cloudflareTunnelManager = null;
  const collectiveOrchestrator = agentManager
    ? createCollectiveOrchestrator({
        agentManager,
        cloudflareTunnelManager: { getStatus: () => (cloudflareTunnelManager ? cloudflareTunnelManager.getStatus() : { enabled: false, state: 'OFF' }) },
        vault: credentialVault
      })
    : null;
  const editorialBatchQueue = agentManager
    ? createEditorialBatchQueue({ agentManager, researchYoutube: resolvedYoutubeResearch, vault: credentialVault, collectiveOrchestrator })
    : null;
  const museMcpConnector = editorialBatchQueue
    ? createMuseMcpConnector({
        editorialBatchQueue,
        collectiveOrchestrator,
        vault: credentialVault,
        localPort: Number.isInteger(museConnectorPort) ? museConnectorPort : (Number(process.env.MR_MUSE_CONNECTOR_PORT) || 4174)
      })
    : null;
  if (museMcpConnector && autoStartMuseConnector) {
    void museMcpConnector.start().catch(() => {});
  }
  if (museMcpConnector && agentManager?.setMuseConnectorStatusProvider) {
    agentManager.setMuseConnectorStatusProvider(() => {
      const mc = museMcpConnector.getStatus();
      const cf = cloudflareTunnelManager?.getStatus?.();
      return {
        configured: Boolean(mc.publicEndpointApproved && mc.publicEndpointUrl && mc.tokenCreatedAt),
        configuredAt: mc.publicEndpointApprovedAt || mc.tokenCreatedAt || null,
        running: Boolean(mc.running),
        bearerVerified: Boolean(mc.tokenCreatedAt && mc.publicEndpointApproved),
        liveExchangeVerified: Boolean(mc.liveExchangeVerified),
        publicEndpointUrl: mc.publicEndpointUrl,
        lastActivityAt: mc.telemetry?.lastClaimAt || mc.telemetry?.lastSubmitAt || null,
        lastSubmitAt: mc.telemetry?.lastSubmitAt || null,
        operationalState: cf?.state === 'STARTING' ? 'CONECTANDO' : (mc.operationalState || 'REPOSO'),
        onDemandLimitationNote: mc.verifiableConsumption?.note || null
      };
    });
  }
  cloudflareTunnelManager = museMcpConnector
    ? createCloudflareTunnelManager({
        museMcpConnector,
        vault: credentialVault,
        projectRoot,
        fetchImpl: accountFetch,
        ...(cloudflareOptions && typeof cloudflareOptions === 'object' ? cloudflareOptions : {})
      })
    : null;
  if (cloudflareTunnelManager && editorialBatchQueue) {
    // Clean up any orphaned cloudflared PID left from an unexpected crash, then probe binary.
    // STRICT ON-DEMAND: NEVER start Cloudflare at app boot unless persisted pending Muse work exists AND Cloudflare is enabled!
    cloudflareTunnelManager.cleanupOrphanPidFile();
    void cloudflareTunnelManager.probeBinary().catch(() => {});

    const syncCombinedMuseDemand = (reason) => {
      const pendingContent = editorialBatchQueue.listPendingMuseBatches().length;
      const pendingBrain = collectiveOrchestrator?.listPendingMuseBrainJobs?.().length ?? 0;
      const activeClaimCount = museMcpConnector.getStatus().activeClaims?.length || 0;
      void cloudflareTunnelManager.syncDemand({
        pendingBatchCount: pendingContent + pendingBrain,
        activeClaimCount,
        reason
      }).catch(() => {});
    };

    editorialBatchQueue.setMuseDemandListener(({ reason }) => syncCombinedMuseDemand(reason));
    collectiveOrchestrator?.setMuseDemandListener?.(({ reason }) => syncCombinedMuseDemand(reason));

    // Recover demand state after restart ONLY if persisted pending Muse content batches or strategic brain jobs exist
    const initialPending = editorialBatchQueue.listPendingMuseBatches().length +
      (collectiveOrchestrator?.listPendingMuseBrainJobs?.().length ?? 0);
    if (initialPending > 0) {
      syncCombinedMuseDemand('restart_recovery');
    }
  }
  let brandManager = null;
  const isKnownChannel = (ch) => demoChannels.includes(ch) || Boolean(brandManager?.getKnownChannelIds(demoChannels).includes(ch));
  const connectionMonitor=createConnectionMonitor({
    vault: credentialVault,
    fetchImpl: accountFetch,
    allowedChannels: demoChannels,
    getAllowedChannels:()=>brandManager?.getKnownChannelIds(demoChannels)??demoChannels,
    isAllowedChannel: isKnownChannel,
    getSocialTargets: () => brandManager?.listMonitorTargets() ?? [],
    onProfilesVerified: (info) => brandManager?.registerConnectionProfile(info),
    onGrantRefreshed: ({ provider, grantFingerprint, updatedRow }) => brandManager?.propagateSharedGrantUpdate(provider, grantFingerprint, updatedRow),
    officialMode: localAccountCheck,
    localAiHandler: persistentAi
  });
  const channelProfiles=createChannelProfiles({vault:credentialVault,allowedChannels:demoChannels,getAllowedChannels:()=>brandManager?.getKnownChannelIds(demoChannels)??demoChannels,overview:id=>connectionMonitor.getOverview(id)});
  brandManager = createBrandChannelManager({
    vault: credentialVault,
    connectionMonitor,
    fetchImpl: accountFetch
  });
  if (localAccountCheck) {
    brandManager.syncFromVault();
  }
  const youtubePublisher = localAccountCheck && credentialVault
    ? createYoutubePublisher({ vault: credentialVault, fetchImpl: accountFetch })
    : null;
  const facebookPublisher = localAccountCheck && credentialVault
    ? createFacebookPublisher({ vault: credentialVault, fetchImpl: accountFetch })
    : null;
  const zernioPublisher = localAccountCheck && credentialVault
    ? createZernioPublisher({ vault: credentialVault, fetchImpl: accountFetch })
    : null;
  const refreshZernioReadiness=createZernioReadinessRefresh({publisher:zernioPublisher,getBrand:id=>brandManager.getBrand(id)});
  const refreshNativeReadiness=createNativeReadinessRefresh({getOverview:scopedOverview,verify:args=>connectionMonitor.handleAction(args)});
  const hybridIdempotencySecret = localAccountCheck && credentialVault
    ? resolvePersistentHybridSecret(idempotencySecret, credentialVault)
    : null;
  const hybridStreamSessions = new Map();
  const brainYoutubeResearchCache = new Map(); // channelId -> { expiresAtMs, data }
  const BRAIN_YT_CACHE_TTL_MS = 10 * 60_000;
  const MAX_STREAM_ASSET_BYTES = 25 * 1024 * 1024;
  const hybridOrchestrator = localAccountCheck && credentialVault
    ? createHybridOrchestrator({
        vault: credentialVault,
        brandManager,
        youtubePublisher,
        facebookPublisher,
        zernioPublisher,
        fetchImpl: accountFetch,
        idempotencySecret: hybridIdempotencySecret
      })
    : null;
  function isLegacyBlockedChannel(ch) {
    return Boolean(localAccountCheck && brandManager?.hasRealBrands() && demoChannels.includes(ch));
  }
  function scopedOverview(ch){
    const overview=connectionMonitor.getOverview(ch);
    const brand=brandManager.getBrand(ch);
    if(!localAccountCheck||!brand)return overview;
    const brandAlerts = scopedAlerts({ channelId: ch });
    return {...overview,alerts:brandAlerts,connections:overview.connections.map(conn=>{
      if(conn.category!=='social')return conn;
      const resolved=brandManager.resolveBrandAccount(ch,conn.provider);
      const off={...conn,channelId:ch,accountId:null,accountName:null,accounts:[],availableAccounts:resolved.candidates.map(a=>({id:a.remoteId,name:a.name,username:a.username??null})),saved:false,power:'OFF',state:'NOT_CONFIGURED',capabilities:{...conn.capabilities,read:'unavailable',publish:'blocked_policy'}};
      if(resolved.status==='ambiguous'){
        return {...off,state:'INSUFFICIENT_PERMISSIONS',destinationRequired:true,lastError:{code:'DESTINATION_SELECTION_REQUIRED',message:'Selecciona explícitamente la cuenta oficial de destino para esta marca.'}};
      }
      if(resolved.status!=='resolved')return off;
      const member=resolved.account;
      if (zernioPublisher && (conn.provider === 'instagram' || conn.provider === 'tiktok')) {
        const zStatus = zernioPublisher.getPublicStatus();
        const zAcc = zStatus?.connected ? (zStatus.accounts ?? []).find(a => a.platform === conn.provider && String(a.id) === String(member.remoteId)) : null;
        if (zAcc && zAcc.isActive !== false && member.credentialRef === `zernio:${conn.provider}:${zAcc.id}`) {
          const zReady = Boolean(zStatus.zeroContentRetention?.active && zStatus.tempStorageConsent && (!zAcc.effectiveContentRetention || zAcc.effectiveContentRetention === 'none'));
          return {
            ...conn,
            channelId: ch,
            storageChannelId: 'zernio',
            credentialRef: member.credentialRef,
            accountId: zAcc.id,
            accountName: zAcc.displayName || zAcc.username || zAcc.id,
            accounts: [{ id: zAcc.id, name: zAcc.displayName || zAcc.username || zAcc.id, username: zAcc.username ?? null }],
            availableAccounts: resolved.candidates.map(a => ({ id: a.remoteId, name: a.name, username: a.username ?? null })),
            saved: true,
            authMode: 'zernio_api_key',
            power: 'ON',
            led: { color: zReady ? 'green' : 'amber', animated: false, power: 'ON', label: zReady ? 'Zernio verificado' : 'Zernio: requisitos pendientes' },
            state: zReady ? 'CONNECTED' : 'INSUFFICIENT_PERMISSIONS',
            tokenStatus: 'N/D',
            connectedAt: zStatus.connectedAt,
            expiresAt: null,
            nextCheckAt: null,
            permissionsGranted: null,
            permissionsMissing: null,
            lastSuccessAt: zStatus.verifiedAt ?? null,
            lastError: null,
            monitoringSuspended: false,
            pendingExternalApproval: false,
            capabilities: { read: 'available', stats: 'unknown', publish: zReady ? 'available' : 'blocked_policy', refresh: 'manual' },
            destinationRequired: false
          };
        }
        if (String(member.credentialRef ?? '').startsWith('zernio:')) return {...off,authMode:'zernio_api_key',led:{color:'gray',animated:false,power:'OFF',label:'Zernio no verificado'}};
      }
      const credRef=member.credentialRef ?? `social:${member.storageChannelId}:${conn.provider}`;
      const source=connectionMonitor.getSnapshotByCredentialRef
        ? connectionMonitor.getSnapshotByCredentialRef(member.storageChannelId, conn.provider, credRef)
        : connectionMonitor.getOverview(member.storageChannelId).connections.find(c=>c.provider===conn.provider);
      const match=source?.accounts?.find(a=>String(a.id)===String(member.remoteId));
      if(!source||!match)return off;
      return {...source,channelId:ch,storageChannelId:member.storageChannelId,credentialRef:credRef,accountId:match.id,accountName:match.name,accounts:[match],availableAccounts:resolved.candidates.map(a=>({id:a.remoteId,name:a.name,username:a.username??null})),destinationRequired:false};
    })};
  }
  function scopedAlerts({ channelId = null, provider = null, severity = null, status = 'all' } = {}) {
    if (!channelId || !localAccountCheck) {
      return connectionMonitor.alerts.list({ channelId, provider, severity, status });
    }
    const brand = brandManager.getBrand(channelId);
    if (!brand) return connectionMonitor.alerts.list({ channelId, provider, severity, status });
    const owned = new Set(brand.accounts.map(a => `${a.storageChannelId}:${a.platform}:${a.remoteId}`));
    const ownedStoragePairs = new Set(brand.accounts.map(a => `${a.storageChannelId}:${a.platform}`));
    const otherStoragePairs = new Set(
      brandManager.listBrands().brands
        .filter(b => b.id !== channelId)
        .flatMap(b => b.accounts.map(a => `${a.storageChannelId}:${a.platform}`))
    );
    return connectionMonitor.alerts.list({ provider, severity, status }).filter(a => {
      if (a.channelId === channelId) return true;
      if (a.accountId && owned.has(`${a.channelId}:${a.provider}:${a.accountId}`)) return true;
      if (!a.accountId && ownedStoragePairs.has(`${a.channelId}:${a.provider}`) && !otherStoragePairs.has(`${a.channelId}:${a.provider}`)) return true;
      return false;
    });
  }
  if (autoStartMonitor && localAccountCheck) {
    connectionMonitor.start({ runStartupCheck: true });
  }
  const server = createServer(async (req, res) => {
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('referrer-policy', 'no-referrer');
    res.setHeader('content-security-policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; font-src 'self' data:; img-src 'self' blob:; media-src blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
    const url = new URL(req.url, 'http://localhost');
    const localOfficial = () => {
      const host = req.headers.host ?? '';
      return officialPublishing && req.socket.localAddress === '127.0.0.1' &&
        req.socket.remoteAddress === '127.0.0.1' && /^127\.0\.0\.1:\d+$/.test(host) &&
        (req.method === 'GET' ? (!req.headers.origin || req.headers.origin === 'http://' + host) :
          req.headers.origin === 'http://' + host);
    };
    const ownerAuthorized = (sessionId = null) => localOfficial() && (
      (ownerSecret && sameToken(req.headers['x-mr-owner-secret'], ownerSecret)) ||
      Boolean(ownerApprovalAuth?.isAuthorized(sessionId))
    );
    const localHybridAuthorized = (sessionId = null) => {
      const host = req.headers.host ?? '';
      return Boolean(hybridOrchestrator) &&
        req.socket.localAddress === '127.0.0.1' &&
        req.socket.remoteAddress === '127.0.0.1' &&
        /^127\.0\.0\.1:\d+$/.test(host) &&
        req.headers.origin === 'http://' + host &&
        (
          (Boolean(ownerSecret) && sameToken(req.headers['x-mr-owner-secret'], ownerSecret)) ||
          Boolean(ownerApprovalAuth?.isAuthorized(sessionId))
        );
    };
    if(url.pathname==='/auth/callback'){
      const host=req.headers.host??'';
      if(req.method!=='GET'||!chatgptOAuth||req.socket.localAddress!=='127.0.0.1'||req.socket.remoteAddress!=='127.0.0.1'||!/^127\.0\.0\.1:\d+$/.test(host)){json(res,403,{code:'SIWC_LOCAL_ONLY'});return;}
      let message='Autorización ChatGPT guardada. Regresa a MR AUTOPOST CLOUD.';
      try{await chatgptOAuth.complete({host,state:url.searchParams.get('state'),code:url.searchParams.get('code'),error:url.searchParams.get('error'),clientId:url.searchParams.get('client_id')});}
      catch(e){message='Autorización no confirmada: '+(e.code??'SIWC_ERROR');}
      res.writeHead(200,{'content-type':'text/plain; charset=utf-8','cache-control':'no-store','referrer-policy':'no-referrer'});res.end(message);return;
    }
    if(url.pathname==='/api/v1/local/oauth/youtube/callback'){
      const host=req.headers.host??'';if(req.method!=='GET'||!googleOAuth||req.socket.localAddress!=='127.0.0.1'||req.socket.remoteAddress!=='127.0.0.1'||!/^127\.0\.0\.1:\d+$/.test(host)){json(res,403,{code:'OAUTH_LOCAL_ONLY'});return;}
      let message='No se confirmó la autorización.';
      const state=url.searchParams.get('state'),entry=oauthResults.get(state);
      if(!entry||entry.host!==host||entry.expires<Date.now()||entry.status!=='pending'){json(res,400,{code:'OAUTH_STATE_INVALID'});return;}
      entry.status='processing';
      try{const completed=await googleOAuth.complete({state,code:url.searchParams.get('code'),error:url.searchParams.get('error'),host});entry.status='saved';const checked=await connectionMonitor.handleAction({action:'verify',channelId:completed.channelId,provider:'youtube'});if(checked.connection?.capabilities?.read==='available'&&checked.connection?.authMode==='oauth'&&['CONNECTED','EXPIRING','INSUFFICIENT_PERMISSIONS'].includes(checked.connection.state)){entry.status='verified';message='YouTube autorizado. Vuelve al publicador: la tarjeta se actualizará automáticamente.';}else message='Autorización guardada; lectura aún no confirmada.';}catch(e){entry.code=['OAUTH_STATE_INVALID','OAUTH_CANCELLED','OAUTH_REAUTH_REQUIRED','OAUTH_REFRESH_MISSING','OAUTH_SCOPE_MISSING','OAUTH_TOKEN_REJECTED','OAUTH_PROVIDER_UNAVAILABLE','NO_ACCOUNTS'].includes(e.code)?e.code:'OAUTH_ERROR';if(entry.status!=='saved')entry.status='error';message='No se confirmó la autorización completa. '+entry.code;}
      res.writeHead(200,{'content-type':'text/plain; charset=utf-8','cache-control':'no-store'});res.end(message);return;
    }
    if (url.pathname === '/api/v1/demo/bootstrap' && req.method === 'GET') {
      for (const [key, session] of sessions) if (session.expires < Date.now()) sessions.delete(key);
      if (sessions.size >= 100) sessions.delete(sessions.keys().next().value);
      const token = randomBytes(32).toString('base64url');
      const csrf = randomBytes(32).toString('base64url');
      sessions.set(token, { principal: demoPrincipal, csrf, expires: Date.now() + 30 * 60_000 });
      json(res, 200, { mode: 'simulation', csrf, channels: demoChannels, authenticated: false },
        { 'set-cookie': `demo_session=${token}; HttpOnly; SameSite=Strict; Path=/api; Max-Age=1800` });
      return;
    }
    if (url.pathname.startsWith('/api/')) {
      const sessionCookieToken = cookie(req, 'demo_session');
      const session = sessions.get(sessionCookieToken);
      if (!session || session.expires < Date.now()) { json(res, 401, { code: 'DEMO_SESSION_REQUIRED' }); return; }
      const authSid = sessionCookieToken || 'default';
      const effectivePrincipal = (p) => {
        const dynamicIds = brandManager?.getKnownChannelIds(demoChannels) ?? demoChannels;
        const existingIds = new Set((p.memberships ?? []).map(m => m.channelId));
        const extra = dynamicIds.filter(id => !existingIds.has(id)).map(channelId => ({ userId: p.id, channelId, role: 'owner', active: true }));
        return extra.length ? { ...p, memberships: [...(p.memberships ?? []), ...extra] } : p;
      };
      if (req.method === 'GET') {
        try {
          if (url.pathname === '/api/v1/local/owner-auth/status') {
            if (!ownerApprovalAuth) { json(res, 200, { configured: false, unlocked: false, disabled: true }); return; }
            json(res, 200, ownerApprovalAuth.getStatus(authSid)); return;
          }
          if (url.pathname === '/api/v1/local/publishing/availability') {
            const hybridReady = Boolean(hybridOrchestrator && localAccountCheck && (ownerSecret || ownerApprovalAuth));
            const officialYoutube = Boolean(officialPublishing && localAccountCheck);
            const platforms = [];
            if (officialYoutube || (hybridReady && youtubePublisher)) platforms.push('youtube');
            if (hybridReady && facebookPublisher) platforms.push('facebook');
            if (hybridReady && zernioPublisher) platforms.push('instagram', 'tiktok');
            const enabled = Boolean((officialYoutube || hybridReady) && platforms.length > 0);
            json(res, 200, {
              enabled,
              platforms: enabled ? platforms : [],
              hybrid: hybridReady,
              officialYoutube,
              ownerAuthConfigured: Boolean(ownerApprovalAuth?.getStatus(authSid)?.configured || ownerSecret),
              ownerAuthUnlocked: Boolean(ownerApprovalAuth?.isAuthorized(authSid)),
              assisted: hybridReady ? ['youtube_community'] : []
            }); return;
          }
          if (url.pathname === '/api/v1/local/publishing/items') {
            if (!ownerAuthorized(authSid)) { json(res,403,{code:'OWNER_AUTH_REQUIRED'});return; }
            const brandId=url.searchParams.get('brandId');
            json(res,200,{publications:await officialPublishing.list(brandId)});return;
          }
          const progressRoute=/^\/api\/v1\/local\/publishing\/progress\/([a-f0-9-]{36})$/.exec(url.pathname);
          if (progressRoute) {
            if (!ownerAuthorized(authSid)) { json(res,403,{code:'OWNER_AUTH_REQUIRED'});return; }
            const status=officialPublishing.progress(url.searchParams.get('brandId'),progressRoute[1]);
            json(res,status?200:404,status??{code:'PROGRESS_NOT_FOUND'});return;
          }
          if (url.pathname.startsWith('/api/v1/ai/')) {
            const aiRes = await aiController.handleGet(url.pathname, url.searchParams, effectivePrincipal(session.principal));
            if (aiRes) { json(res, aiRes.status, aiRes.body); return; }
          }
          if (url.pathname === '/api/v1/channels') {
            json(res, 200, service.listChannels(session.principal)); return;
          }
          if (url.pathname === '/api/v1/capabilities') {
            json(res, 200, service.listCapabilities()); return;
          }
          if (url.pathname === '/api/v1/publications') {
            json(res, 200, service.listPublications(session.principal, url.searchParams.get('channelId'))); return;
          }
          if(url.pathname==='/api/v1/local/workflow-readiness'){
            const ch=url.searchParams.get('channelId')||'demo';
            if(isLegacyBlockedChannel(ch)){json(res,403,{code:'LEGACY_CHANNEL_BLOCKED_IN_OFFICIAL_MODE'});return;}
            if(!isKnownChannel(ch)){json(res,400,{code:'INVALID_CHANNEL'});return;}
            await Promise.all([refreshZernioReadiness(ch),refreshNativeReadiness(ch)]);
            json(res,200,evaluateWorkflowReadiness(scopedOverview(ch),{localAgents:agentManager?.getStatus()??null}));return;
          }
          if (url.pathname === '/api/v1/local/connections') {
            const ch = url.searchParams.get('channelId') || 'demo';
            if(isLegacyBlockedChannel(ch)){json(res,403,{code:'LEGACY_CHANNEL_BLOCKED_IN_OFFICIAL_MODE'});return;}
            json(res,200,scopedOverview(ch));return;
          }
          if (url.pathname === '/api/v1/local/destination-contract') {
            const ch = url.searchParams.get('channelId') || '';
            const platform = url.searchParams.get('platform') || '';
            const accountId = url.searchParams.get('accountId') || null;
            if (isLegacyBlockedChannel(ch)) { json(res, 403, { code: 'LEGACY_CHANNEL_BLOCKED_IN_OFFICIAL_MODE' }); return; }
            if (!isKnownChannel(ch)) { json(res, 400, { code: 'INVALID_CHANNEL' }); return; }
            json(res, 200, { contract: brandManager.resolveDestinationContract(ch, platform, accountId) }); return;
          }
          if (url.pathname === '/api/v1/local/brands') {
            json(res, 200, { officialMode: localAccountCheck, ...brandManager.listBrands() }); return;
          }
          if (url.pathname === '/api/v1/local/youtube-playlists') {
            const ch = url.searchParams.get('channelId') || '';
            if (isLegacyBlockedChannel(ch)) { json(res, 403, { code: 'LEGACY_CHANNEL_BLOCKED_IN_OFFICIAL_MODE' }); return; }
            if (!ch || !isKnownChannel(ch)) { json(res, 400, { code: 'INVALID_CHANNEL' }); return; }
            if (!youtubePublisher?.listPlaylists || !brandManager?.resolveBrandAccount) {
              json(res, 200, { officialMode: localAccountCheck, playlists: [] }); return;
            }
            const resolved = brandManager.resolveBrandAccount(ch, 'youtube');
            if (resolved.status !== 'resolved') {
              json(res, 200, { officialMode: localAccountCheck, playlists: [], reason: resolved.status }); return;
            }
            try {
              const playlists = await youtubePublisher.listPlaylists({
                storageChannelId: resolved.account.storageChannelId,
                credentialRef: resolved.account.credentialRef,
                accountId: resolved.account.remoteId
              });
              json(res, 200, { officialMode: localAccountCheck, playlists }); return;
            } catch (plErr) {
              json(res, 200, { officialMode: localAccountCheck, playlists: [], errorCode: plErr?.code || 'PLAYLIST_FETCH_FAILED' }); return;
            }
          }
          if (url.pathname === '/api/v1/local/brands/overview') {
            const overview = brandManager.getOverview();
            const hybridItems = hybridOrchestrator ? hybridOrchestrator.listJobs(null) : [];
            const scheduledCount = hybridItems.filter(i => i.state === 'remote_scheduled').length;
            const publishedCount = hybridItems.filter(i => i.state === 'published_confirmed').length;
            const agentSummary = agentManager ? agentManager.getStatus() : null;
            json(res, 200, {
              officialMode: localAccountCheck,
              ...overview,
              scheduledCount,
              publishedCount,
              aiSummary: agentSummary ? { readyCount: agentSummary.readyCount, totalCount: agentSummary.totalCount, allFourReady: agentSummary.allFourReady } : null
            }); return;
          }
          if (url.pathname === '/api/v1/local/vault/health') {
            if (!credentialVault?.getHealth) {
              json(res, 200, { officialMode: localAccountCheck, persistentVault: Boolean(credentialVault), health: null }); return;
            }
            json(res, 200, { officialMode: localAccountCheck, persistentVault: true, health: credentialVault.getHealth() }); return;
          }
          if (url.pathname === '/api/v1/local/agents/status') {
            if (!agentManager) { json(res, 200, { officialMode: false, agents: {}, list: [], allFourReady: false, readyCount: 0, totalCount: 4, readyProviders: [], missingProviders: ['gpt', 'claude', 'gemini', 'muse'], mandatoryModeDefault: 'collective_resilient', zeroCostEnforced: true, museConnector: null, cloudflareTunnel: null, orchestrator: null, vaultHealth: null }); return; }
            json(res, 200, { officialMode: true, ...agentManager.getStatus(), museConnector: museMcpConnector ? museMcpConnector.getStatus() : null, cloudflareTunnel: cloudflareTunnelManager ? cloudflareTunnelManager.getStatus() : null, orchestrator: collectiveOrchestrator ? collectiveOrchestrator.getOrchestratorStatus(url.searchParams.get('channelId') || null) : null, vaultHealth: credentialVault?.getHealth ? credentialVault.getHealth() : null }); return;
          }
          if (url.pathname === '/api/v1/local/agents/memory') {
            if (!collectiveOrchestrator) { json(res, 200, { officialMode: false, memory: null }); return; }
            const ch = url.searchParams.get('channelId') || 'default';
            if (ch !== 'default') {
              if (isLegacyBlockedChannel(ch)) { json(res, 403, { code: 'LEGACY_CHANNEL_BLOCKED_IN_OFFICIAL_MODE' }); return; }
              if (!isKnownChannel(ch)) { json(res, 400, { code: 'INVALID_CHANNEL' }); return; }
            }
            json(res, 200, { officialMode: true, memory: collectiveOrchestrator.getChannelMemory(ch), orchestrator: collectiveOrchestrator.getOrchestratorStatus(ch) }); return;
          }
          if (url.pathname === '/api/v1/local/brain/analyze') {
            if (!collectiveOrchestrator) {
              json(res, 200, { officialMode: false, job: null, analysis: null, museConnector: null, cloudflareTunnel: null }); return;
            }
            const jobId = url.searchParams.get('jobId');
            const ch = url.searchParams.get('channelId') || null;
            if (ch && isLegacyBlockedChannel(ch)) { json(res, 403, { code: 'LEGACY_CHANNEL_BLOCKED_IN_OFFICIAL_MODE' }); return; }
            let job = jobId
              ? collectiveOrchestrator.getBrainAnalysisJob(jobId)
              : collectiveOrchestrator.getLatestBrainAnalysisJob(ch);
            if (job && ch && job.channelId !== ch) {
              json(res, 403, { code: 'CROSS_CHANNEL_DENIED' }); return;
            }
            json(res, 200, {
              officialMode: true,
              job,
              analysis: job?.analysis ?? null,
              museConnector: museMcpConnector ? museMcpConnector.getStatus() : null,
              cloudflareTunnel: cloudflareTunnelManager ? cloudflareTunnelManager.getStatus() : null
            }); return;
          }
          if (url.pathname === '/api/v1/local/agents/batch') {
            if (!editorialBatchQueue) { json(res, 200, { officialMode: false, batch: null, batches: [], notifications: [], museConnector: null, cloudflareTunnel: null }); return; }
            const batchId = url.searchParams.get('batchId');
            const ch = url.searchParams.get('channelId') || null;
            if (ch && isLegacyBlockedChannel(ch)) { json(res, 403, { code: 'LEGACY_CHANNEL_BLOCKED_IN_OFFICIAL_MODE' }); return; }
            const batch = batchId ? editorialBatchQueue.getBatchStatus(batchId) : editorialBatchQueue.getLatestBatch(ch);
            if (batch && ch && batch.channelId !== ch) {
              json(res, 403, { code: 'CROSS_CHANNEL_DENIED' }); return;
            }
            json(res, 200, {
              officialMode: true,
              batch,
              batches: editorialBatchQueue.listBatches(ch),
              notifications: editorialBatchQueue.listNotifications({ channelId: ch }),
              museConnector: museMcpConnector ? museMcpConnector.getStatus() : null,
              cloudflareTunnel: cloudflareTunnelManager ? cloudflareTunnelManager.getStatus() : null
            }); return;
          }
          if (url.pathname === '/api/v1/local/zernio/status') {
            if (!zernioPublisher) { json(res, 200, { connected: false, officialMode: false, accounts: [], zeroContentRetention: { active: false, mode: 'unknown' } }); return; }
            json(res, 200, { officialMode: true, ...zernioPublisher.getPublicStatus() }); return;
          }
          if (url.pathname === '/api/v1/local/hybrid/preflight') {
            const ch = url.searchParams.get('channelId') || '';
            if (isLegacyBlockedChannel(ch)) { json(res, 403, { code: 'LEGACY_CHANNEL_BLOCKED_IN_OFFICIAL_MODE' }); return; }
            if (!hybridOrchestrator) { json(res, 403, { code: 'LOCAL_ACCOUNT_CHECK_DISABLED' }); return; }
            json(res, 200, await hybridOrchestrator.preflightAll(ch)); return;
          }
          if (url.pathname === '/api/v1/local/hybrid/jobs') {
            const ch = url.searchParams.get('channelId') || '';
            if (ch && isLegacyBlockedChannel(ch)) { json(res, 403, { code: 'LEGACY_CHANNEL_BLOCKED_IN_OFFICIAL_MODE' }); return; }
            if (!hybridOrchestrator) { json(res, 200, { items: [] }); return; }
            json(res, 200, { items: hybridOrchestrator.listJobs(ch || null) }); return;
          }
          if (url.pathname === '/api/v1/local/profile-avatar') {
            const brandId = url.searchParams.get('brandId') || '';
            const platform = url.searchParams.get('platform') || '';
            const accountId = url.searchParams.get('accountId') || '';
            const img = await brandManager.fetchSafeAvatar({ brandId, platform, accountId });
            res.writeHead(200, {
              'content-type': img.contentType,
              'cache-control': 'private, max-age=900',
              'x-content-type-options': 'nosniff'
            });
            res.end(img.bytes); return;
          }
          if (url.pathname === '/api/v1/local/alerts') {
            const ch = url.searchParams.get('channelId') || null;
            if(ch && isLegacyBlockedChannel(ch)){json(res,403,{code:'LEGACY_CHANNEL_BLOCKED_IN_OFFICIAL_MODE'});return;}
            const provider = url.searchParams.get('provider') || null;
            const severity = url.searchParams.get('severity') || null;
            const status = url.searchParams.get('status') || 'all';
            json(res, 200, {
              alerts: scopedAlerts({ channelId: ch, provider, severity, status }),
              resolvedTtlMs: connectionMonitor.alerts.getResolvedTtlMs(),
              smtp: connectionMonitor.alerts.getSmtpStatus()
            }); return;
          }
          json(res, 404, { code: 'NOT_FOUND' });
        } catch (error) { json(res, errorStatus(error), { code: error.code ?? 'INVALID_REQUEST' }); }
        return;
      }
      if (req.method !== 'POST' || !sameToken(req.headers['x-csrf-token'], session.csrf)) {
        json(res, 403, { code: 'CSRF_OR_METHOD' }); return;
      }
      try {
        if (url.pathname.startsWith('/api/v1/local/owner-auth/')) {
          const host = req.headers.host ?? '';
          if (!ownerApprovalAuth || req.socket.localAddress !== '127.0.0.1' || req.socket.remoteAddress !== '127.0.0.1' || !/^127\.0\.0\.1:\d+$/.test(host) || req.headers.origin !== 'http://' + host) {
            json(res, 403, { code: 'OWNER_AUTH_LOCAL_ONLY' }); return;
          }
          const body = await readJson(req, 16384);
          if (url.pathname === '/api/v1/local/owner-auth/setup') {
            json(res, 200, ownerApprovalAuth.setup({ ...body, sessionId: authSid })); return;
          }
          if (url.pathname === '/api/v1/local/owner-auth/authorize') {
            json(res, 200, ownerApprovalAuth.authorize({ ...body, sessionId: authSid })); return;
          }
          if (url.pathname === '/api/v1/local/owner-auth/change') {
            json(res, 200, ownerApprovalAuth.changeKey({ ...body, sessionId: authSid })); return;
          }
          if (url.pathname === '/api/v1/local/owner-auth/revoke') {
            json(res, 200, ownerApprovalAuth.revoke(authSid)); return;
          }
          if (url.pathname === '/api/v1/local/owner-auth/recovery/request') {
            json(res, 200, ownerApprovalAuth.requestRecovery()); return;
          }
          if (url.pathname === '/api/v1/local/owner-auth/recovery/confirm') {
            json(res, 200, ownerApprovalAuth.confirmRecovery({ ...body, sessionId: authSid })); return;
          }
          json(res, 404, { code: 'NOT_FOUND' }); return;
        }
        if (url.pathname === '/api/v1/local/media/recognize') {
          const host = req.headers.host ?? '';
          if (!localAccountCheck || req.socket.localAddress !== '127.0.0.1' || req.socket.remoteAddress !== '127.0.0.1' || !/^127\.0\.0\.1:\d+$/.test(host) || req.headers.origin !== 'http://' + host) {
            json(res, 403, { code: 'LOCAL_MEDIA_RECOGNITION_DISABLED' }); return;
          }
          const body = await readJson(req, 12 * 1024 * 1024);
          const ch = String(body?.channelId || 'default');
          if (isLegacyBlockedChannel(ch)) { json(res, 403, { code: 'LEGACY_CHANNEL_BLOCKED_IN_OFFICIAL_MODE' }); return; }
          const rec = await recognizePieceMedia({ piece: body?.piece ?? {}, channelId: ch, agentManager });
          json(res, 200, { ok: rec.ok, recognition: rec }); return;
        }
        if (url.pathname === '/api/v1/local/lab/preflight') {
          const host = req.headers.host ?? '';
          if (!localAccountCheck || !brandManager || req.socket.localAddress !== '127.0.0.1' || req.socket.remoteAddress !== '127.0.0.1' || !/^127\.0\.0\.1:\d+$/.test(host) || req.headers.origin !== 'http://' + host) {
            json(res, 403, { code: 'LAB_DISABLED' }); return;
          }
          const body = await readJson(req, 65536);
          const ch = String(body?.channelId || '');
          const platform = String(body?.platform || 'youtube').toLowerCase();
          const format = String(body?.format || 'reel').toLowerCase();
          const slideCount = Number(body?.slideCount || 0);
          const scheduledFor = body?.scheduledFor || null;
          const publishImmediately = body?.publishImmediately === true;
          const hasSrtEs = Boolean(body?.hasSrtEs);
          const hasSrtEn = Boolean(body?.hasSrtEn);
          const allowWithoutSrtForLab = body?.allowWithoutSrtForLab === true;
          if (!isKnownChannel(ch)) { json(res, 400, { code: 'INVALID_CHANNEL' }); return; }
          if (isLegacyBlockedChannel(ch)) { json(res, 403, { code: 'LEGACY_CHANNEL_BLOCKED_IN_OFFICIAL_MODE' }); return; }

          const requestedAt = new Date().toISOString();
          let contract = { authorized: false, reason: 'ACCOUNT_NOT_FOUND', officialAccountId: null, storageChannelId: null };
          try {
            contract = brandManager.resolveDestinationContract(ch, platform, body?.accountId || null);
          } catch (err) {
            contract = { authorized: false, reason: err?.code || 'ACCOUNT_NOT_FOUND', message: err?.message || null, officialAccountId: null, storageChannelId: null };
          }
          let hybridCheck = null;
          try {
            hybridCheck = hybridOrchestrator ? await hybridOrchestrator.preflight(ch) : null;
          } catch {}
          const netPreflight = hybridCheck?.networks?.[platform] ?? null;
          const compat = computePlatformCompatibility(format, { networks: [platform], slideCount })[platform];

          let scheduleCheck = { ok: true, mode: publishImmediately ? 'immediate' : 'scheduled', note: null };
          if (platform === 'youtube' && publishImmediately && (format === 'carousel' || format === 'photos')) {
            scheduleCheck = { ok: false, mode: 'immediate', code: 'YOUTUBE_CAROUSEL_UNSUPPORTED', note: compat?.message || 'YouTube no admite carruseles automáticos.' };
          } else if (scheduledFor) {
            const ms = Date.parse(scheduledFor);
            const diffMin = Number.isFinite(ms) ? Math.round((ms - Date.now()) / 60_000) : -1;
            const minLead = platform === 'facebook' ? 10 : 15;
            if (!Number.isFinite(ms) || diffMin < minLead) {
              scheduleCheck = {
                ok: false,
                mode: 'scheduled',
                code: 'SCHEDULE_TOO_SOON',
                firstValidAt: new Date(Date.now() + (minLead + 2) * 60_000).toISOString(),
                note: `${platform} requiere programar al menos +${minLead} minutos desde ahora.`
              };
            } else if (ms > Date.now() + 75 * 86_400_000) {
              scheduleCheck = {
                ok: false,
                mode: 'scheduled',
                code: 'SCHEDULE_TOO_FAR',
                note: 'La fecha excede el horizonte máximo permitido.'
              };
            } else {
              scheduleCheck.limaIso = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(ms) + ' ' + new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Lima', hour: '2-digit', minute: '2-digit', hour12: false }).format(ms);
            }
          }

          const srtOk = platform !== 'youtube' || (hasSrtEs && hasSrtEn) || allowWithoutSrtForLab;
          const auditNotice = platform === 'youtube'
            ? 'Nota oficial de Google YouTube Data API v3: si tu proyecto OAuth sigue sin auditoría/verificación aprobada, YouTube mantendrá las subidas en privado hasta completar la auditoría.'
            : null;
          const ownerUnlocked = Boolean(ownerApprovalAuth?.isAuthorized(authSid) || ownerSecret);
          const canPublishReal = Boolean(
            contract?.authorized === true &&
            netPreflight?.publishReady !== false &&
            compat?.compatible !== false &&
            scheduleCheck.ok &&
            srtOk &&
            ownerUnlocked
          );
          json(res, 200, {
            requestedAt,
            respondedAt: new Date().toISOString(),
            channelId: ch,
            platform,
            format,
            contract,
            networkPreflight: netPreflight,
            formatCompatibility: compat,
            scheduleCheck,
            srtRequirement: { ok: srtOk, requiredEsEn: platform === 'youtube', hasSrtEs, hasSrtEn, allowWithoutSrtForLab },
            ownerAuthUnlocked: ownerUnlocked,
            canPublishReal,
            auditNotice,
            sideEffects: 'NONE_PREFLIGHT_ONLY'
          }); return;
        }
        if (url.pathname.startsWith('/api/v1/local/publishing/')) {
          if (!ownerAuthorized(authSid)) { json(res,403,{code:'OWNER_AUTH_REQUIRED'});return; }
          const media=/^\/api\/v1\/local\/publishing\/transfer\/([a-f0-9-]{36})$/.exec(url.pathname);
          if (media) {
            const brandId=String(req.headers['x-mr-brand-id']??'');
            const contentLength=Number(req.headers['x-mr-media-size']??req.headers['content-length']);
            const offset=Number(req.headers['x-mr-offset']??0);
            json(res,200,await officialPublishing.transfer({brandId,id:media[1],stream:req,contentLength,offset}));return;
          }
          const body=await readJson(req, url.pathname.endsWith('/captions')?600000:65536);
          if (url.pathname === '/api/v1/local/publishing/approve') {
            json(res,200,await officialPublishing.approve(body));return;
          }
          if (url.pathname === '/api/v1/local/publishing/reconcile-transfer') {
            json(res,200,await officialPublishing.reconcileTransfer(body.brandId,body.id));return;
          }
          if (url.pathname === '/api/v1/local/publishing/captions') {
            json(res,200,await officialPublishing.captionsAndSchedule(body));return;
          }
          if (url.pathname === '/api/v1/local/publishing/schedule') {
            json(res,200,await officialPublishing.schedule(body.brandId,body.id));return;
          }
          if (url.pathname === '/api/v1/local/publishing/reconcile-remote') {
            json(res,200,await officialPublishing.reconcileRemote(body.brandId,body.id));return;
          }
          json(res,404,{code:'NOT_FOUND'});return;
        }
        if (url.pathname === '/api/v1/local/hybrid/stream/init') {
          if (!localHybridAuthorized(authSid)) { json(res, 403, { code: 'OWNER_AUTH_REQUIRED' }); return; }
          const body = await readJson(req, 65536);
          if (body?.brandId && isLegacyBlockedChannel(body.brandId)) { json(res, 403, { code: 'LEGACY_CHANNEL_BLOCKED_IN_OFFICIAL_MODE' }); return; }
          if (body?.approved !== true || !body?.item || typeof body.item !== 'object') { json(res, 400, { code: 'APPROVAL_REQUIRED' }); return; }
          const nowMs = Date.now();
          for (const [sid, sess] of hybridStreamSessions) if (sess.expiresAt <= nowMs) hybridStreamSessions.delete(sid);
          if (hybridStreamSessions.size >= 8) { json(res, 429, { code: 'STREAM_SESSION_LIMIT' }); return; }
          const streamSessionId = randomUUID();
          hybridStreamSessions.set(streamSessionId, {
            brandId: String(body.brandId ?? ''),
            item: { ...body.item },
            coverAsset: null,
            images: [],
            expiresAt: nowMs + 5 * 60_000
          });
          json(res, 200, { streamSessionId }); return;
        }
        const hybridStreamAssetRoute = /^\/api\/v1\/local\/hybrid\/stream\/([a-f0-9-]{36})\/asset$/.exec(url.pathname);
        if (hybridStreamAssetRoute) {
          if (!localHybridAuthorized(authSid)) { json(res, 403, { code: 'OWNER_AUTH_REQUIRED' }); return; }
          const sess = hybridStreamSessions.get(hybridStreamAssetRoute[1]);
          if (!sess || sess.expiresAt <= Date.now()) { hybridStreamSessions.delete(hybridStreamAssetRoute[1]); json(res, 404, { code: 'STREAM_SESSION_NOT_FOUND' }); return; }
          if (req.headers['content-type'] !== 'application/octet-stream') { json(res, 415, { code: 'STREAM_BINARY_REQUIRED' }); return; }
          const role = String(req.headers['x-mr-asset-role'] ?? '');
          if (role !== 'cover' && role !== 'slide') { json(res, 400, { code: 'INVALID_ASSET_ROLE' }); return; }
          const chunks = [];
          let total = 0;
          for await (const chunk of req) {
            total += chunk.length;
            if (total > MAX_STREAM_ASSET_BYTES) { json(res, 413, { code: 'ASSET_TOO_LARGE' }); return; }
            chunks.push(chunk);
          }
          const bytes = Buffer.concat(chunks, total);
          const mimeType = String(req.headers['x-mr-asset-mime'] ?? 'image/jpeg').slice(0, 64);
          const filename = String(req.headers['x-mr-asset-name'] ?? (role === 'cover' ? 'cover.jpg' : 'slide.jpg')).slice(0, 120);
          const digest = createHash('sha256').update(bytes).digest('hex');
          if (role === 'cover') {
            sess.coverAsset = { bytes, mimeType, filename, digest, byteCount: bytes.length };
          } else {
            if (sess.images.length >= 35) { json(res, 400, { code: 'TOO_MANY_SLIDES' }); return; }
            const order = Number(req.headers['x-mr-asset-order'] ?? (sess.images.length + 1));
            sess.images.push({ order, type: 'image', filename, mimeType, bytes, byteCount: bytes.length, digest });
          }
          json(res, 200, { ok: true, role, byteCount: bytes.length, digest }); return;
        }
        const hybridStreamExecRoute = /^\/api\/v1\/local\/hybrid\/stream\/([a-f0-9-]{36})\/execute$/.exec(url.pathname);
        if (hybridStreamExecRoute) {
          if (!localHybridAuthorized(authSid)) { json(res, 403, { code: 'OWNER_AUTH_REQUIRED' }); return; }
          const sid = hybridStreamExecRoute[1];
          const sess = hybridStreamSessions.get(sid);
          if (!sess || sess.expiresAt <= Date.now()) { hybridStreamSessions.delete(sid); json(res, 404, { code: 'STREAM_SESSION_NOT_FOUND' }); return; }
          hybridStreamSessions.delete(sid);
          try {
            const raw = sess.item;
            const mediaSizeHeader = Number(req.headers['x-mr-media-size'] ?? req.headers['content-length'] ?? 0);
            const isBinaryStream = req.headers['content-type'] === 'application/octet-stream' && Number.isSafeInteger(mediaSizeHeader) && mediaSizeHeader > 0;
            const sortedImages = [...sess.images].sort((a, b) => a.order - b.order);
            const decoded = {
              ...raw,
              stream: isBinaryStream ? req : null,
              bytes: null,
              byteCount: isBinaryStream ? mediaSizeHeader : (raw.byteCount ?? 0),
              coverAsset: sess.coverAsset,
              images: sortedImages,
              assets: raw.format === 'carousel' && sortedImages.length
                ? sortedImages
                : (isBinaryStream ? [{ type: 'video', stream: req, byteCount: mediaSizeHeader, digest: raw.contentDigest, filename: raw.filename ?? 'video.mp4', mimeType: raw.mimeType ?? 'video/mp4' }] : [])
            };
            const result = await hybridOrchestrator.executeApprovedBatch({
              brandId: sess.brandId,
              approved: true,
              items: [decoded]
            });
            const first = result.outcomes?.[0] ?? null;
            json(res, 200, { batchId: result.batchId, item: first, outcomes: result.outcomes, transport: 'stream' }); return;
          } finally {
            sess.coverAsset = null;
            sess.images = [];
          }
        }
        if (url.pathname === '/api/v1/local/hybrid/execute-stream') {
          if (!localHybridAuthorized(authSid)) { json(res, 403, { code: 'OWNER_AUTH_REQUIRED' }); return; }
          if (req.headers['content-type'] !== 'application/octet-stream') { json(res, 415, { code: 'STREAM_BINARY_REQUIRED' }); return; }
          const metaHeader = String(req.headers['x-mr-hybrid-meta'] ?? '');
          if (!metaHeader || metaHeader.length > 65536) { json(res, 400, { code: 'STREAM_META_REQUIRED' }); return; }
          let meta;
          try { meta = JSON.parse(Buffer.from(metaHeader, 'base64url').toString('utf8')); }
          catch { json(res, 400, { code: 'STREAM_META_INVALID' }); return; }
          if (meta?.brandId && isLegacyBlockedChannel(meta.brandId)) { json(res, 403, { code: 'LEGACY_CHANNEL_BLOCKED_IN_OFFICIAL_MODE' }); return; }
          if (meta?.approved !== true || !meta?.item || typeof meta.item !== 'object') { json(res, 400, { code: 'APPROVAL_REQUIRED' }); return; }
          const byteCount = Number(req.headers['x-mr-media-size'] ?? req.headers['content-length']);
          if (!Number.isSafeInteger(byteCount) || byteCount < 1) { json(res, 400, { code: 'STREAM_LENGTH_REQUIRED' }); return; }
          const raw = meta.item;
          const decoded = {
            ...raw,
            stream: req,
            bytes: null,
            byteCount,
            coverAsset: null,
            images: [],
            assets: [{ type: 'video', stream: req, byteCount, digest: raw.contentDigest, filename: raw.filename ?? 'video.mp4', mimeType: raw.mimeType ?? 'video/mp4' }]
          };
          const result = await hybridOrchestrator.executeApprovedBatch({
            brandId: meta.brandId,
            approved: true,
            items: [decoded]
          });
          const first = result.outcomes?.[0] ?? null;
          json(res, 200, { batchId: result.batchId, item: first, outcomes: result.outcomes, transport: 'stream' }); return;
        }
        if (url.pathname === '/api/v1/local/hybrid/execute-item') {
          if (!localHybridAuthorized(authSid)) { json(res, 403, { code: 'OWNER_AUTH_REQUIRED' }); return; }
          const body = await readJson(req, 64 * 1024 * 1024);
          if (body?.brandId && isLegacyBlockedChannel(body.brandId)) { json(res, 403, { code: 'LEGACY_CHANNEL_BLOCKED_IN_OFFICIAL_MODE' }); return; }
          if (body?.approved !== true || !body?.item || typeof body.item !== 'object') { json(res, 400, { code: 'APPROVAL_REQUIRED' }); return; }
          const raw = body.item;
          const mediaBytes = typeof raw.mediaBase64 === 'string' && raw.mediaBase64.length > 0 ? Buffer.from(raw.mediaBase64, 'base64') : null;
          const coverBytes = typeof raw.coverBase64 === 'string' && raw.coverBase64.length > 0 ? Buffer.from(raw.coverBase64, 'base64') : null;
          const decodedImages = Array.isArray(raw.images)
            ? raw.images.map((img, idx) => {
                const bytes = typeof img.dataBase64 === 'string' ? Buffer.from(img.dataBase64, 'base64') : null;
                return bytes ? {
                  order: img.order ?? (idx + 1),
                  type: 'image',
                  filename: img.filename ?? `slide_${String(idx + 1).padStart(3, '0')}.jpg`,
                  mimeType: img.mimeType ?? 'image/jpeg',
                  bytes,
                  byteCount: bytes.length,
                  digest: createHash('sha256').update(bytes).digest('hex')
                } : null;
              }).filter(Boolean)
            : [];
          const decoded = {
            ...raw,
            bytes: mediaBytes,
            byteCount: mediaBytes ? mediaBytes.length : (raw.byteCount ?? 0),
            coverAsset: coverBytes ? { bytes: coverBytes, mimeType: raw.coverMimeType ?? 'image/jpeg' } : null,
            images: decodedImages,
            assets: raw.format === 'carousel' && decodedImages.length
              ? decodedImages
              : (mediaBytes ? [{ type: 'video', bytes: mediaBytes, digest: raw.contentDigest, filename: raw.filename ?? 'video.mp4', mimeType: raw.mimeType ?? 'video/mp4' }] : [])
          };
          delete decoded.mediaBase64;
          delete decoded.coverBase64;
          const result = await hybridOrchestrator.executeApprovedBatch({
            brandId: body.brandId,
            approved: true,
            items: [decoded]
          });
          const first = result.outcomes?.[0] ?? null;
          json(res, 200, { batchId: result.batchId, item: first, outcomes: result.outcomes }); return;
        }
        if (url.pathname === '/api/v1/local/hybrid/confirm-assisted') {
          if (!localHybridAuthorized(authSid)) { json(res, 403, { code: 'OWNER_AUTH_REQUIRED' }); return; }
          const body = await readJson(req, 65536);
          if (body?.brandId && isLegacyBlockedChannel(body.brandId)) { json(res, 403, { code: 'LEGACY_CHANNEL_BLOCKED_IN_OFFICIAL_MODE' }); return; }
          const job = hybridOrchestrator.confirmAssistedManual({
            brandId: body.brandId,
            id: body.id,
            manualUrl: body.manualUrl ?? null
          });
          json(res, 200, { job }); return;
        }
        const captionRoute=url.pathname==='/api/v1/local/youtube-captions';
        if(captionRoute){const host=req.headers.host??'';if(!localCaptionUpload||req.socket.localAddress!=='127.0.0.1'||req.socket.remoteAddress!=='127.0.0.1'||!/^127\.0\.0\.1:\d+$/.test(host)||req.headers.origin!=='http://'+host){json(res,403,{code:'LOCAL_CAPTION_UPLOAD_DISABLED'});return;}}
        const body = await readJson(req,captionRoute?600000:url.pathname==='/api/v1/local/ai-connection'?14500000:url.pathname==='/api/v1/local/agents/batch'?12*1024*1024:(url.pathname==='/api/v1/local/agents/action'||url.pathname==='/api/v1/local/agents/consensus')?262144:65536);
        if(captionRoute){json(res,200,await uploadYoutubeCaptions(body,accountFetch));return;}
        if(url.pathname==='/api/v1/local/schedule-context'){
          const host=req.headers.host??'';
          if(!localAccountCheck||!credentialVault||req.socket.localAddress!=='127.0.0.1'||req.socket.remoteAddress!=='127.0.0.1'||!/^127\.0\.0\.1:\d+$/.test(host)||req.headers.origin!=='http://'+host){json(res,403,{code:'LOCAL_ACCOUNT_CHECK_DISABLED'});return;}
          if(isLegacyBlockedChannel(body.channelId)){json(res,403,{code:'LEGACY_CHANNEL_BLOCKED_IN_OFFICIAL_MODE'});return;}
          if(!isKnownChannel(body.channelId)){json(res,400,{code:'INVALID_CHANNEL'});return;}
          if(!evaluateWorkflowReadiness(scopedOverview(body.channelId),{networks:['youtube']}).social.some(s=>s.provider==='youtube'&&s.ready)){json(res,409,{code:'WORKFLOW_CONNECTIONS_REQUIRED'});return;}
          const youtube=scopedOverview(body.channelId).connections.find(c=>c.provider==='youtube');
          const stored=credentialVault.get(youtube?.credentialRef ?? ('social:'+(youtube?.storageChannelId??body.channelId)+':youtube'));
          const result=await readYoutubeScheduleContext({row:stored?{...stored,accounts:stored.accounts.filter(a=>a.id===youtube?.accountId)}:null,fetchImpl:accountFetch});
          json(res,200,result);return;
        }
        if(url.pathname==='/api/v1/local/destination-contract/verify'){
          const host=req.headers.host??'';
          if(!localAccountCheck||req.socket.localAddress!=='127.0.0.1'||req.socket.remoteAddress!=='127.0.0.1'||!/^127\.0\.0\.1:\d+$/.test(host)||req.headers.origin!=='http://'+host){json(res,403,{code:'LOCAL_ACCOUNT_CHECK_DISABLED'});return;}
          // Public HTTP callers can NEVER bypass current destination selection!
          const verdict=brandManager.verifyDestinationContract(body?.contract,{requirePublishPermission:body?.requirePublishPermission===true});
          json(res,verdict.valid?200:409,verdict);return;
        }
        if (url.pathname === '/api/v1/local/agents/action') {
          const host = req.headers.host ?? '', origin = req.headers.origin;
          if (!agentManager || req.socket.localAddress !== '127.0.0.1' || req.socket.remoteAddress !== '127.0.0.1' || !/^127\.0\.0\.1:\d+$/.test(host) || origin !== 'http://' + host) {
            json(res, 403, { code: 'LOCAL_AI_DISABLED' }); return;
          }
          const { action, provider } = body ?? {};
          if (action === 'status') { json(res, 200, { officialMode: true, ...agentManager.getStatus() }); return; }
          if (action === 'verify_all') { json(res, 200, { officialMode: true, ...(await agentManager.verifyAll({ liveCheck: body.liveCheck !== false })) }); return; }
          if (action === 'verify') { const agent = await agentManager.verify(provider, { liveCheck: body.liveCheck !== false }); json(res, 200, { officialMode: true, agent, ...agentManager.getStatus() }); return; }
          if (action === 'install') { const r = await agentManager.install(provider, { confirmed: body.confirmed === true }); json(res, 200, { officialMode: true, ...r, ...agentManager.getStatus() }); return; }
          if (action === 'login' || action === 'reconnect' || action === 'switch_account') {
            const r = await agentManager.startLogin(provider, { profileId: body.profileId ?? null, switchAccount: action === 'switch_account' || body.switchAccount === true });
            json(res, 200, { officialMode: true, ...r, ...agentManager.getStatus() }); return;
          }
          if (action === 'poll_login') { const r = await agentManager.pollLogin(provider); json(res, 200, { officialMode: true, ...r, ...agentManager.getStatus() }); return; }
          if (action === 'cancel_login') { const r = agentManager.cancelLogin(provider); json(res, 200, { officialMode: true, ...r, ...agentManager.getStatus() }); return; }
          if (action === 'set_workspace_url') {
            const r = agentManager.setWorkspaceUrl(provider, body.workspaceUrl ?? '');
            if (provider === 'muse' && museMcpConnector) {
              try { museMcpConnector.configure({ workspaceUrl: body.workspaceUrl ?? '' }); } catch {}
            }
            json(res, 200, { officialMode: true, ...r, ...agentManager.getStatus(), museConnector: museMcpConnector ? museMcpConnector.getStatus() : null }); return;
          }
          if (action === 'muse_connector_status') {
            if (!museMcpConnector) { json(res, 404, { code: 'MUSE_CONNECTOR_UNAVAILABLE' }); return; }
            json(res, 200, { officialMode: true, museConnector: museMcpConnector.getStatus(), ...agentManager.getStatus() }); return;
          }
          if (action === 'muse_connector_reveal_token') {
            if (!museMcpConnector) { json(res, 404, { code: 'MUSE_CONNECTOR_UNAVAILABLE' }); return; }
            json(res, 200, { officialMode: true, tokenInfo: museMcpConnector.getBearerTokenForOwner(), museConnector: museMcpConnector.getStatus() }); return;
          }
          if (action === 'muse_connector_rotate_token') {
            if (!museMcpConnector) { json(res, 404, { code: 'MUSE_CONNECTOR_UNAVAILABLE' }); return; }
            const rotated = museMcpConnector.rotateToken();
            json(res, 200, { officialMode: true, museConnector: rotated, tokenInfo: museMcpConnector.getBearerTokenForOwner() }); return;
          }
          if (action === 'muse_connector_configure') {
            if (!museMcpConnector) { json(res, 404, { code: 'MUSE_CONNECTOR_UNAVAILABLE' }); return; }
            const updated = museMcpConnector.configure({
              publicEndpointUrl: body.publicEndpointUrl,
              publicEndpointApproved: body.publicEndpointApproved,
              workspaceUrl: body.workspaceUrl,
              scheduledIntervalMinutes: body.scheduledIntervalMinutes
            });
            json(res, 200, { officialMode: true, museConnector: updated, ...agentManager.getStatus() }); return;
          }
          if (action === 'muse_connector_start') {
            if (!museMcpConnector) { json(res, 404, { code: 'MUSE_CONNECTOR_UNAVAILABLE' }); return; }
            await museMcpConnector.start();
            json(res, 200, { officialMode: true, museConnector: museMcpConnector.getStatus() }); return;
          }
          if (action === 'muse_connector_stop') {
            if (!museMcpConnector) { json(res, 404, { code: 'MUSE_CONNECTOR_UNAVAILABLE' }); return; }
            await cloudflareTunnelManager?.stop({ reason: 'connector_stopped', drainActive: false }).catch(() => {});
            await museMcpConnector.stop();
            json(res, 200, { officialMode: true, museConnector: museMcpConnector.getStatus(), cloudflareTunnel: cloudflareTunnelManager ? cloudflareTunnelManager.getStatus() : null }); return;
          }
          if (action === 'cloudflare_status') {
            if (!cloudflareTunnelManager) { json(res, 404, { code: 'CLOUDFLARE_MANAGER_UNAVAILABLE' }); return; }
            json(res, 200, { officialMode: true, cloudflareTunnel: cloudflareTunnelManager.getStatus(), museConnector: museMcpConnector.getStatus() }); return;
          }
          if (action === 'cloudflare_configure') {
            if (!cloudflareTunnelManager) { json(res, 404, { code: 'CLOUDFLARE_MANAGER_UNAVAILABLE' }); return; }
            const cf = cloudflareTunnelManager.configure({
              enabled: body.enabled,
              onDemandAutoManage: body.onDemandAutoManage,
              mode: body.mode,
              tunnelToken: body.tunnelToken,
              publicHostnameUrl: body.publicHostnameUrl,
              maxActiveMinutes: body.maxActiveMinutes,
              maxConsecutiveErrors: body.maxConsecutiveErrors,
              drainGraceMs: body.drainGraceMs
            });
            json(res, 200, { officialMode: true, cloudflareTunnel: cf, museConnector: museMcpConnector.getStatus(), ...agentManager.getStatus() }); return;
          }
          if (action === 'cloudflare_start') {
            if (!cloudflareTunnelManager) { json(res, 404, { code: 'CLOUDFLARE_MANAGER_UNAVAILABLE' }); return; }
            const cf = await cloudflareTunnelManager.start({ reason: 'manual_owner' });
            json(res, 200, { officialMode: true, cloudflareTunnel: cf, museConnector: museMcpConnector.getStatus() }); return;
          }
          if (action === 'cloudflare_stop') {
            if (!cloudflareTunnelManager) { json(res, 404, { code: 'CLOUDFLARE_MANAGER_UNAVAILABLE' }); return; }
            const cf = await cloudflareTunnelManager.stop({ reason: 'manual_owner', drainActive: true });
            json(res, 200, { officialMode: true, cloudflareTunnel: cf, museConnector: museMcpConnector.getStatus() }); return;
          }
          if (action === 'cloudflare_verify') {
            if (!cloudflareTunnelManager) { json(res, 404, { code: 'CLOUDFLARE_MANAGER_UNAVAILABLE' }); return; }
            const cf = await cloudflareTunnelManager.verify();
            json(res, 200, { officialMode: true, cloudflareTunnel: cf, museConnector: museMcpConnector.getStatus() }); return;
          }
          if (action === 'cloudflare_reconnect') {
            if (!cloudflareTunnelManager) { json(res, 404, { code: 'CLOUDFLARE_MANAGER_UNAVAILABLE' }); return; }
            const cf = await cloudflareTunnelManager.reconnect();
            json(res, 200, { officialMode: true, cloudflareTunnel: cf, museConnector: museMcpConnector.getStatus() }); return;
          }
          if (action === 'confirm_session') {
            const r = await agentManager.confirmSession(provider, {
              confirmedByUser: body.confirmedByUser === true,
              accountName: body.accountName ?? null,
              accountEmail: body.accountEmail ?? null,
              plan: body.plan ?? null,
              model: body.model ?? null,
              promotionalBalance: body.promotionalBalance ?? null,
              quotaExhausted: body.quotaExhausted === true,
              sessionTtlHours: body.sessionTtlHours ?? null,
              liveCheck: body.liveCheck !== false
            });
            json(res, 200, { officialMode: true, ...r, ...agentManager.getStatus() }); return;
          }
          if (action === 'create_assisted_handoff') {
            const r = agentManager.createAssistedHandoff(provider, {
              confirmed: body.confirmed === true,
              pieceLabel: body.pieceLabel ?? 'Prueba editorial corta',
              prompt: body.prompt ?? '',
              systemInstructions: body.systemInstructions ?? '',
              model: body.model ?? null,
              networks: Array.isArray(body.networks) ? body.networks : []
            });
            json(res, 200, { officialMode: true, ...r, ...agentManager.getStatus() }); return;
          }
          if (action === 'submit_assisted_response') {
            const r = agentManager.submitAssistedResponse(provider, {
              confirmed: body.confirmed === true,
              handoffId: body.handoffId ?? '',
              responseText: body.responseText ?? ''
            });
            json(res, 200, { officialMode: true, ...r, ...agentManager.getStatus() }); return;
          }
          if (action === 'select_profile') { const agent = await agentManager.selectProfile(provider, body.profileId); json(res, 200, { officialMode: true, agent, ...agentManager.getStatus() }); return; }
          if (action === 'select_model') { const agent = agentManager.selectModel(provider, body.modelId); json(res, 200, { officialMode: true, agent, ...agentManager.getStatus() }); return; }
          if (action === 'set_auth_mode') { const agent = agentManager.setAuthMode(provider, body.mode); json(res, 200, { officialMode: true, agent, ...agentManager.getStatus() }); return; }
          if (action === 'check_updates') { json(res, 200, { officialMode: true, ...(await agentManager.checkUpdates(provider ?? null)) }); return; }
          if (action === 'disconnect') { const agent = await agentManager.disconnect(provider); json(res, 200, { officialMode: true, agent, ...agentManager.getStatus() }); return; }
          json(res, 400, { code: 'INVALID_AGENT_ACTION' }); return;
        }
        if (url.pathname === '/api/v1/local/agents/batch') {
          const host = req.headers.host ?? '', origin = req.headers.origin;
          if (!editorialBatchQueue || req.socket.localAddress !== '127.0.0.1' || req.socket.remoteAddress !== '127.0.0.1' || !/^127\.0\.0\.1:\d+$/.test(host) || origin !== 'http://' + host) {
            json(res, 403, { code: 'LOCAL_AI_DISABLED' }); return;
          }
          if (body?.channelId && isLegacyBlockedChannel(body.channelId)) {
            json(res, 403, { code: 'LEGACY_CHANNEL_BLOCKED_IN_OFFICIAL_MODE' }); return;
          }
          const { action } = body ?? {};
          if (action === 'start') {
            const batch = editorialBatchQueue.startBatch({
              channelId: body.channelId ?? 'default',
              confirmed: body.confirmed === true,
              allowPartialAgents: body.allowPartialAgents === true,
              partialConsentConfirmed: body.partialConsentConfirmed === true,
              requireGeminiCoordinator: body.requireGeminiCoordinator === true,
              allowDegradedWithoutGemini: body.allowDegradedWithoutGemini === true,
              targetLanguage: typeof body.targetLanguage === 'string' ? body.targetLanguage : 'es',
              pieces: Array.isArray(body.pieces) ? body.pieces : [],
              scheduleContext: body.scheduleContext ?? null,
              copyLength: typeof body.copyLength === 'string' ? body.copyLength : 'balanced',
              concurrency: Number.isFinite(Number(body.concurrency)) ? Number(body.concurrency) : 3,
              shareChannelResearch: body.shareChannelResearch !== false,
              forceRegenerate: body.forceRegenerate === true
            });
            json(res, 202, { officialMode: true, batch, notifications: editorialBatchQueue.listNotifications(body.channelId ?? null), agents: agentManager.getStatus() }); return;
          }
          if (action === 'translate') {
            const batch = editorialBatchQueue.translateBatch({
              batchId: body.batchId,
              targetLanguage: typeof body.targetLanguage === 'string' ? body.targetLanguage : 'es',
              pieceIds: Array.isArray(body.pieceIds) ? body.pieceIds : null,
              confirmed: body.confirmed === true
            });
            json(res, 202, { officialMode: true, batch, notifications: editorialBatchQueue.listNotifications(batch.channelId ?? null) }); return;
          }
          if (action === 'retry_missing') {
            const batch = editorialBatchQueue.retryMissingPieces(body.batchId, {
              updatedPieces: Array.isArray(body.updatedPieces) ? body.updatedPieces : []
            });
            json(res, 200, { officialMode: true, batch, notifications: editorialBatchQueue.listNotifications() }); return;
          }
          if (action === 'pause') {
            const batch = editorialBatchQueue.pauseBatch(body.batchId);
            json(res, 200, { officialMode: true, batch, notifications: editorialBatchQueue.listNotifications() }); return;
          }
          if (action === 'resume') {
            const batch = editorialBatchQueue.resumeBatch(body.batchId, {
              allowDegradedWithoutGemini: body.allowDegradedWithoutGemini === true
            });
            json(res, 200, { officialMode: true, batch, notifications: editorialBatchQueue.listNotifications(batch.channelId ?? null) }); return;
          }
          if (action === 'cancel') {
            const batch = editorialBatchQueue.cancelBatch(body.batchId);
            json(res, 200, { officialMode: true, batch, notifications: editorialBatchQueue.listNotifications() }); return;
          }
          if (action === 'retry_failed') {
            const batch = editorialBatchQueue.retryFailed(body.batchId);
            json(res, 200, { officialMode: true, batch, notifications: editorialBatchQueue.listNotifications() }); return;
          }
          if (action === 'fallback_muse') {
            const batch = editorialBatchQueue.fallbackMuseToCollective(body.batchId, {
              reason: typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim().slice(0, 80) : 'OWNER_MUSE_CONTINGENCY'
            });
            json(res, 200, { officialMode: true, batch, notifications: editorialBatchQueue.listNotifications() }); return;
          }
          if (action === 'submit_muse_batch') {
            const resSubmit = await editorialBatchQueue.submitMuseBatchResponse({
              batchId: body.batchId,
              responseText: body.responseText ?? '',
              confirmed: body.confirmed === true
            });
            json(res, 200, { officialMode: true, ...resSubmit, notifications: editorialBatchQueue.listNotifications(), agents: agentManager.getStatus() }); return;
          }
          if (action === 'ack_notifications') {
            const notifications = editorialBatchQueue.ackNotifications({ id: body.id ?? null, all: body.all === true, channelId: body.channelId ?? null });
            json(res, 200, { officialMode: true, notifications }); return;
          }
          json(res, 400, { code: 'INVALID_BATCH_ACTION' }); return;
        }
        if (url.pathname === '/api/v1/local/brain/analyze') {
          const host = req.headers.host ?? '', origin = req.headers.origin;
          if (!collectiveOrchestrator || req.socket.localAddress !== '127.0.0.1' || req.socket.remoteAddress !== '127.0.0.1' || !/^127\.0\.0\.1:\d+$/.test(host) || origin !== 'http://' + host) {
            json(res, 403, { code: 'LOCAL_AI_DISABLED' }); return;
          }
          if (body?.action === 'resume') {
            const job = collectiveOrchestrator.resumeBrainAnalysisJob(String(body.jobId || ''), {
              allowDegradedWithoutGemini: body.allowDegradedWithoutGemini === true
            });
            const settled = body?.async === true ? job : await collectiveOrchestrator.waitForBrainJobIdle(job.jobId);
            json(res, (settled.status === 'running' || settled.status === 'awaiting_muse') ? 202 : 200, {
              officialMode: true,
              jobId: settled.jobId,
              job: settled,
              analysis: settled.analysis ?? null,
              cloudflareTunnel: cloudflareTunnelManager ? cloudflareTunnelManager.getStatus() : null
            }); return;
          }
          if (body?.action === 'fallback_muse') {
            const job = collectiveOrchestrator.fallbackMuseBrainJob(String(body.jobId || ''), {
              reason: typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim().slice(0, 80) : 'OWNER_MUSE_CONTINGENCY'
            });
            const settled = await collectiveOrchestrator.waitForBrainJobIdle(job.jobId);
            json(res, 200, {
              officialMode: true,
              jobId: settled.jobId,
              job: settled,
              analysis: settled.analysis ?? null,
              cloudflareTunnel: cloudflareTunnelManager ? cloudflareTunnelManager.getStatus() : null
            }); return;
          }
          if (body?.action === 'cancel') {
            const job = collectiveOrchestrator.cancelBrainAnalysisJob(String(body.jobId || ''));
            json(res, 200, {
              officialMode: true,
              jobId: job.jobId,
              job,
              analysis: job.analysis ?? null,
              cloudflareTunnel: cloudflareTunnelManager ? cloudflareTunnelManager.getStatus() : null
            }); return;
          }
          const ch = String(body?.channelId ?? '').trim();
          if (!ch) { json(res, 400, { code: 'BRAIN_ANALYSIS_CHANNEL_REQUIRED' }); return; }
          if (isLegacyBlockedChannel(ch)) { json(res, 403, { code: 'LEGACY_CHANNEL_BLOCKED_IN_OFFICIAL_MODE' }); return; }
          const brand = brandManager?.getBrand(ch) ?? null;
          const selectedAccounts = (brand?.accounts ?? [])
            .filter((a) => a.isSelectedDestination === true)
            .map((a) => ({ ...a, channelId: ch }));
          const hybridJobs = hybridOrchestrator?.listJobs ? hybridOrchestrator.listJobs(ch) : [];
          const batches = editorialBatchQueue?.listBatches ? editorialBatchQueue.listBatches(ch) : [];
          let ytResearch = null;
          let ytAnalytics = null;
          let ytResearchError = null;
          if (body?.includeYoutubeResearch === true) {
            const cachedYt = brainYoutubeResearchCache.get(ch);
            if (!body?.forceRefresh && cachedYt && cachedYt.expiresAtMs > Date.now()) {
              ytResearch = cachedYt.data;
              ytAnalytics = cachedYt.analytics ?? null;
            } else {
              try {
                ytResearch = await resolvedYoutubeResearch({
                  channelId: ch,
                  analysis: {
                    label: brand?.name || ch,
                    format: 'reel',
                    networks: ['youtube', 'instagram', 'facebook', 'tiktok'],
                    extractedTerms: [brand?.name || ch].filter(Boolean),
                    nicheTerms: Array.isArray(body?.nicheTerms) ? body.nicheTerms : [],
                    briefText: brand?.name || ch
                  }
                });
              } catch (err) {
                ytResearch = null;
                ytResearchError = err?.code || err?.message || 'YOUTUBE_RESEARCH_UNAVAILABLE';
              }
              try {
                const ytMember = brandManager?.resolveBrandAccount(ch, 'youtube')?.account;
                const ytRow = ytMember && credentialVault
                  ? credentialVault.get(ytMember.credentialRef ?? `social:${ytMember.storageChannelId}:youtube`)
                  : null;
                if (ytRow?.token && ytMember?.remoteId) {
                  ytAnalytics = await readYoutubeScheduleContext({ row: ytRow, accountId: ytMember.remoteId, fetchImpl: accountFetch }).catch(() => null);
                }
              } catch {}
              if (ytResearch || ytAnalytics) {
                brainYoutubeResearchCache.set(ch, { expiresAtMs: Date.now() + BRAIN_YT_CACHE_TTL_MS, data: ytResearch, analytics: ytAnalytics });
              }
            }
          }
          const stageTimeoutOverride = Number(body?.stageTimeoutMs);
          const museWaitOverride = Number(body?.museWaitTimeoutMs ?? process.env.MR_BRAIN_MUSE_WAIT_MS);
          const startedJob = collectiveOrchestrator.startBrainAnalysisJob({
            channelId: ch,
            brand,
            accounts: selectedAccounts,
            publications: hybridJobs,
            batches,
            youtubeResearch: ytResearch,
            youtubeAnalytics: ytAnalytics,
            youtubeResearchError: ytResearchError,
            primaryLanguage: body?.primaryLanguage ?? null,
            targetLanguage: body?.targetLanguage ?? body?.primaryLanguage ?? brand?.editorialLanguage ?? null,
            operatorTimezone: body?.operatorTimezone ?? brand?.timezone ?? 'America/Lima',
            forceRefresh: body?.forceRefresh === true,
            useMuseMcp: Boolean(museMcpConnector),
            requireGeminiCoordinator: body?.requireGeminiCoordinator === true,
            allowDegradedWithoutGemini: body?.allowDegradedWithoutGemini === true,
            ...(Number.isFinite(stageTimeoutOverride) && stageTimeoutOverride > 0 ? { stageTimeoutMs: stageTimeoutOverride } : {}),
            ...(Number.isFinite(museWaitOverride) && museWaitOverride > 0 ? { museWaitTimeoutMs: museWaitOverride } : {})
          });
          const settled = body?.async === true
            ? startedJob
            : await collectiveOrchestrator.waitForBrainJobIdle(startedJob.jobId);
          const httpStatus = (settled.status === 'awaiting_muse' || settled.status === 'running') ? 202 : 200;
          json(res, httpStatus, {
            officialMode: true,
            jobId: settled.jobId,
            job: settled,
            analysis: settled.analysis ?? null,
            museConnector: museMcpConnector ? museMcpConnector.getStatus() : null,
            cloudflareTunnel: cloudflareTunnelManager ? cloudflareTunnelManager.getStatus() : null
          }); return;
        }
        if (url.pathname === '/api/v1/local/agents/consensus') {
          const host = req.headers.host ?? '', origin = req.headers.origin;
          if (!consensusEngine || req.socket.localAddress !== '127.0.0.1' || req.socket.remoteAddress !== '127.0.0.1' || !/^127\.0\.0\.1:\d+$/.test(host) || origin !== 'http://' + host) {
            json(res, 403, { code: 'LOCAL_AI_DISABLED' }); return;
          }
          if (body?.channelId && isLegacyBlockedChannel(body.channelId)) {
            json(res, 403, { code: 'LEGACY_CHANNEL_BLOCKED_IN_OFFICIAL_MODE' }); return;
          }
          const result = await consensusEngine.runConsensus({
            confirmed: body?.confirmed === true,
            allowPartialAgents: body?.allowPartialAgents === true,
            partialConsentConfirmed: body?.partialConsentConfirmed === true,
            resilientCollective: body?.strictRequireAllFour !== true,
            piece: body?.piece ?? {},
            channelId: body?.channelId ?? null,
            scheduleContext: body?.scheduleContext ?? null,
            museAssistedResponse: typeof body?.museAssistedResponse === 'string' ? body.museAssistedResponse : null,
            assistedResume: body?.assistedResume && typeof body.assistedResume === 'object' ? body.assistedResume : null,
            timeoutMs: Number.isFinite(Number(body?.timeoutMs)) ? Math.min(180_000, Math.max(5_000, Number(body.timeoutMs))) : 120_000
          });
          json(res, 200, { ...result, agents: agentManager.getStatus() }); return;
        }
        if(url.pathname==='/api/v1/local/ai-connection'){
          const host=req.headers.host??'';
          if(!localAccountCheck||req.socket.localAddress!=='127.0.0.1'||req.socket.remoteAddress!=='127.0.0.1'||!/^127\.0\.0\.1:\d+$/.test(host)||req.headers.origin!=='http://'+host){json(res,403,{code:'LOCAL_AI_DISABLED'});return;}
          if(body.channelId&&isLegacyBlockedChannel(body.channelId)){json(res,403,{code:'LEGACY_CHANNEL_BLOCKED_IN_OFFICIAL_MODE'});return;}
          if(['prepare','transcribe'].includes(body.action)&&credentialVault&&(body.confirmed!==true||typeof body.batchId!=='string'||!body.budget)){json(res,400,{code:'AI_BUDGET_REQUIRED'});return;}
          if(body.action==='prepare'){
            const ch=body.channelId,networks=Array.isArray(body.pieces)?body.pieces.flatMap(p=>Array.isArray(p?.networks)?p.networks:[]):[];
            if(!isKnownChannel(ch)||!evaluateWorkflowReadiness(scopedOverview(ch),{networks}).ready){json(res,409,{code:'WORKFLOW_CONNECTIONS_REQUIRED'});return;}
          }
          session.localAi??=persistentAi??createLocalAiSession({fetchImpl:accountFetch});
          json(res,200,await session.localAi(body));return;
        }
        if(url.pathname==='/api/v1/local/oauth/chatgpt'){
          const host=req.headers.host??'';
          if(!chatgptOAuth||req.socket.localAddress!=='127.0.0.1'||req.socket.remoteAddress!=='127.0.0.1'||!/^127\.0\.0\.1:\d+$/.test(host)||req.headers.origin!=='http://'+host){json(res,403,{code:'SIWC_LOCAL_ONLY'});return;}
          const sessionId=cookie(req,'demo_session');
          let result;
          if(body.action==='start')result=chatgptOAuth.begin({host,sessionId,profileId:body.profileId??null});
          else if(body.action==='poll')result=chatgptOAuth.poll({host,sessionId,state:body.state});
          else if(body.action==='status')result=chatgptOAuth.status();
          else if(body.action==='models')result=await chatgptOAuth.models();
          else if(body.action==='select')result=chatgptOAuth.select(body.profileId);
          else if(body.action==='signout')result=await chatgptOAuth.signOut();
          else{json(res,400,{code:'SIWC_ACTION_INVALID'});return;}
          json(res,200,result);return;
        }
        if(url.pathname==='/api/v1/local/oauth/youtube/start'){
          const host=req.headers.host??'';if(!googleOAuth||req.socket.localAddress!=='127.0.0.1'||req.socket.remoteAddress!=='127.0.0.1'||!/^127\.0\.0\.1:\d+$/.test(host)||req.headers.origin!=='http://'+host){json(res,403,{code:'OAUTH_LOCAL_ONLY'});return;}
          if(body.channelId&&isLegacyBlockedChannel(body.channelId)){json(res,403,{code:'LEGACY_CHANNEL_BLOCKED_IN_OFFICIAL_MODE'});return;}
          const sessionId=cookie(req,'demo_session');const result=googleOAuth.begin({channelId:body.channelId,clientId:body.clientId,clientSecret:body.clientSecret,host,sessionId,allowedChannels:brandManager.getKnownChannelIds(demoChannels)});for(const [key,value] of oauthResults)if(value.expires<Date.now()||value.sessionId===sessionId&&value.channelId===body.channelId)oauthResults.delete(key);oauthResults.set(new URL(result.url).searchParams.get('state'),{status:'pending',host,sessionId,channelId:body.channelId,expires:Date.now()+600000});json(res,200,result);return;
        }
        if(url.pathname==='/api/v1/local/oauth/youtube/status'){
          const host=req.headers.host??'',entry=oauthResults.get(body.state);
          if(body.channelId&&isLegacyBlockedChannel(body.channelId)){json(res,403,{code:'LEGACY_CHANNEL_BLOCKED_IN_OFFICIAL_MODE'});return;}
          if(!googleOAuth||req.socket.localAddress!=='127.0.0.1'||req.socket.remoteAddress!=='127.0.0.1'||req.headers.origin!=='http://'+host||!entry||entry.host!==host||entry.sessionId!==cookie(req,'demo_session')||entry.channelId!==body.channelId||entry.expires<Date.now()){json(res,400,{code:'OAUTH_STATE_INVALID'});return;}
          json(res,200,{status:entry.status,code:entry.code??null});return;
        }
        if(url.pathname==='/api/v1/local/channel-profiles'){
          const host=req.headers.host??'';if(!localAccountCheck||req.socket.localAddress!=='127.0.0.1'||req.socket.remoteAddress!=='127.0.0.1'||!/^127\.0\.0\.1:\d+$/.test(host)||req.headers.origin!=='http://'+host){json(res,403,{code:'LOCAL_ACCOUNT_CHECK_DISABLED'});return;}
          if(body.channelId&&isLegacyBlockedChannel(body.channelId)){json(res,403,{code:'LEGACY_CHANNEL_BLOCKED_IN_OFFICIAL_MODE'});return;}
          json(res,200,channelProfiles(body));return;
        }
        if (url.pathname === '/api/v1/local/connections/action') {
          const host=req.headers.host??'', origin=req.headers.origin;
          if(!localAccountCheck||req.socket.localAddress!=='127.0.0.1'||req.socket.remoteAddress!=='127.0.0.1'||!/^127\.0\.0\.1:\d+$/.test(host)||origin!=='http://'+host){json(res,403,{code:'LOCAL_ACCOUNT_CHECK_DISABLED'});return;}
          // Never allow HTTP clients to supply or forge a vault credentialRef!
          if(body && Object.hasOwn(body, 'credentialRef')){json(res,403,{code:'CLIENT_CREDENTIAL_REF_FORBIDDEN'});return;}
          if(body.channelId && isLegacyBlockedChannel(body.channelId)){json(res,403,{code:'LEGACY_CHANNEL_BLOCKED_IN_OFFICIAL_MODE'});return;}
          const cleanBody = { ...body };
          delete cleanBody.credentialRef;
          let targetBody = cleanBody;
          const isSocial = ['facebook','instagram','youtube','tiktok'].includes(cleanBody.provider);
          if (isSocial && brandManager.hasRealBrands() && !cleanBody.channelId) {
            json(res, 400, { code: 'BRAND_ID_REQUIRED' }); return;
          }
          if (cleanBody.channelId && isSocial) {
            const brand = brandManager.getBrand(cleanBody.channelId);
            if (!brand && brandManager.hasRealBrands()) {
              json(res, 404, { code: 'BRAND_NOT_FOUND' }); return;
            }
            if (brand && ['replace', 'reconnect'].includes(cleanBody.action)) {
              const resolved = brandManager.resolveBrandAccount(brand.id, cleanBody.provider, cleanBody.accountId ?? null);
              if (resolved.status !== 'resolved') {
                json(res, 409, { code: resolved.status === 'ambiguous' ? 'DESTINATION_SELECTION_REQUIRED' : 'AMBIGUOUS_OR_MISSING_BRAND_ACCOUNT' }); return;
              }
              const mapped = resolved.account;
              const credRef = mapped.credentialRef ?? `social:${mapped.storageChannelId}:${mapped.platform}`;
              targetBody = { ...cleanBody, channelId: mapped.storageChannelId, credentialRef: credRef };
            } else if (brand && !['connect', 'replace', 'reconnect'].includes(cleanBody.action)) {
              const resolved = brandManager.resolveBrandAccount(brand.id, cleanBody.provider, cleanBody.accountId ?? null);
              if (resolved.status !== 'resolved') {
                json(res, 409, { code: resolved.status === 'ambiguous' ? 'DESTINATION_SELECTION_REQUIRED' : 'AMBIGUOUS_OR_MISSING_BRAND_ACCOUNT' }); return;
              }
              const mapped = resolved.account;
              const credRef = mapped.credentialRef ?? `social:${mapped.storageChannelId}:${mapped.platform}`;
              if (cleanBody.action === 'revoke') {
                const dep = brandManager.findSharedGrantDependents(brand.id, mapped.platform, mapped.remoteId);
                if (dep.shared && cleanBody.confirmSharedRevoke !== true) {
                  json(res, 409, { code: 'SHARED_REMOTE_GRANT_DEPENDENCY', dependents: dep.dependents }); return;
                }
              }
              if (cleanBody.action === 'disconnect') {
                const detached = brandManager.detachAccountLocal(brand.id, mapped.platform, mapped.remoteId);
                if (detached.removedVaultKey) {
                  await connectionMonitor.handleAction({ ...cleanBody, channelId: mapped.storageChannelId, credentialRef: credRef });
                }
                json(res, 200, { connection: scopedOverview(brand.id).connections.find(c => c.provider === mapped.platform), remoteRevoked: false, detached: true }); return;
              }
              targetBody = { ...cleanBody, channelId: mapped.storageChannelId, credentialRef: credRef };
              // Recover a token saved by the former Connect button under the brand alias.
              // Only explicit Verify, same Facebook Page, newer verified timestamp, and exact
              // original grant account set. Verify live before replacing the original credential.
              if (cleanBody.provider === 'facebook' && cleanBody.action === 'verify' && credentialVault) {
                const aliasRef = `social:${brand.id}:facebook`;
                const candidate = aliasRef !== credRef ? credentialVault.get(aliasRef) : null;
                const previous = credentialVault.get(credRef);
                const ids = row => (row?.accounts ?? []).map(a => String(a.id)).sort();
                const oldIds = ids(previous);
                const candidateIds = ids(candidate);
                if (candidate?.token && candidate.platform === 'facebook' &&
                    oldIds.includes(String(mapped.remoteId)) &&
                    JSON.stringify(oldIds) === JSON.stringify(candidateIds) &&
                    Date.parse(candidate.verifiedAt ?? '') > Date.parse(previous?.verifiedAt ?? '')) {
                  targetBody = { ...targetBody, action:'replace', token:candidate.token, version:candidate.version ?? 'v27.0', remember:true };
                }
              }
            }
          }
          const actionResult = await connectionMonitor.handleAction(targetBody);
          // Return the actual scoped brand card, not a successful unrelated credential snapshot.
          if (isSocial && cleanBody.channelId && brandManager.getBrand(cleanBody.channelId) &&
              ['connect','replace','reconnect','verify'].includes(cleanBody.action)) {
            const scoped = scopedOverview(cleanBody.channelId).connections.find(c => c.provider === cleanBody.provider);
            if (scoped) actionResult.connection = scoped;
          }
          json(res,200,actionResult);return;
        }
        if (url.pathname === '/api/v1/local/zernio/action') {
          const host=req.headers.host??'', origin=req.headers.origin;
          if(!zernioPublisher||req.socket.localAddress!=='127.0.0.1'||req.socket.remoteAddress!=='127.0.0.1'||!/^127\.0\.0\.1:\d+$/.test(host)||origin!=='http://'+host){json(res,403,{code:'LOCAL_ACCOUNT_CHECK_DISABLED'});return;}
          const { action } = body ?? {};
          if (action === 'connect') {
            const status = await zernioPublisher.connect({ apiKey: body.apiKey, tempStorageConsent: body.tempStorageConsent === true });
            const synced = hybridOrchestrator.syncZernioAccountsToBrand(body.brandId ?? null);
            json(res, 200, { zernio: status, syncedAccounts: synced, brands: brandManager.listBrands() }); return;
          }
          if (action === 'refresh') {
            const status = await zernioPublisher.refreshStatus();
            const synced = hybridOrchestrator.syncZernioAccountsToBrand(body.brandId ?? null);
            json(res, 200, { zernio: status, syncedAccounts: synced, brands: brandManager.listBrands() }); return;
          }
          if (action === 'assign_account') {
            const assigned = hybridOrchestrator.assignZernioAccountToBrand(body);
            json(res, 200, { zernio: zernioPublisher.getPublicStatus(), ...assigned, brands: brandManager.listBrands() }); return;
          }
          if (action === 'consent') {
            json(res, 200, { zernio: zernioPublisher.setTempStorageConsent(body.tempStorageConsent === true) }); return;
          }
          if (action === 'creator_info') {
            json(res, 200, { creatorInfo: await zernioPublisher.getTikTokCreatorInfo(body.accountId) }); return;
          }
          if (action === 'disconnect') {
            json(res, 200, { zernio: zernioPublisher.disconnect() }); return;
          }
          json(res, 400, { code: 'INVALID_ZERNIO_ACTION' }); return;
        }
        if (url.pathname === '/api/v1/local/hybrid/reconcile') {
          const host=req.headers.host??'', origin=req.headers.origin;
          if(!hybridOrchestrator||req.socket.localAddress!=='127.0.0.1'||req.socket.remoteAddress!=='127.0.0.1'||!/^127\.0\.0\.1:\d+$/.test(host)||origin!=='http://'+host){json(res,403,{code:'LOCAL_ACCOUNT_CHECK_DISABLED'});return;}
          if(body.channelId&&isLegacyBlockedChannel(body.channelId)){json(res,403,{code:'LEGACY_CHANNEL_BLOCKED_IN_OFFICIAL_MODE'});return;}
          json(res, 200, await hybridOrchestrator.reconcileAll(body.channelId)); return;
        }
        if (url.pathname === '/api/v1/local/brands/action') {
          const host=req.headers.host??'', origin=req.headers.origin;
          if(!localAccountCheck||req.socket.localAddress!=='127.0.0.1'||req.socket.remoteAddress!=='127.0.0.1'||!/^127\.0\.0\.1:\d+$/.test(host)||origin!=='http://'+host){json(res,403,{code:'LOCAL_ACCOUNT_CHECK_DISABLED'});return;}
          const { action } = body ?? {};
          if (action === 'create') { json(res, 200, { brand: brandManager.createBrand(body), ...brandManager.listBrands() }); return; }
          if (action === 'update') { json(res, 200, { brand: brandManager.updateBrand(body), ...brandManager.listBrands() }); return; }
          if (action === 'activate') { json(res, 200, { ...brandManager.setActiveBrand(body.brandId), ...brandManager.listBrands() }); return; }
          if (action === 'move_account') { json(res, 200, brandManager.moveAccount(body)); return; }
          if (action === 'link_shared_connection') { json(res, 200, { brand: brandManager.linkSharedConnection(body), ...brandManager.listBrands() }); return; }
          if (action === 'unlink_shared_connection') { json(res, 200, { brand: brandManager.unlinkSharedConnection(body), ...brandManager.listBrands() }); return; }
          if (action === 'select_destination') { json(res, 200, { brand: brandManager.selectDestination(body), ...brandManager.listBrands() }); return; }
          if (action === 'delete') { json(res, 200, brandManager.deleteBrand(body.brandId)); return; }
          if (action === 'refresh_stats') {
            const currentBrand=brandManager.getBrand(body.brandId);
            if(!currentBrand)throw Object.assign(new Error('BRAND_NOT_FOUND'),{code:'BRAND_NOT_FOUND',status:404});
            let zernioRefreshError=null;
            const connectedZernio=zernioPublisher?.getPublicStatus();
            if(connectedZernio?.connected&&currentBrand.accounts?.some(a=>connectedZernio.accounts.some(z=>z.platform===a.platform&&String(z.id)===String(a.remoteId)))){
              try{await zernioPublisher.refreshStatus();}catch(e){zernioRefreshError=e.code??'ZERNIO_REFRESH_FAILED';}
            }
            json(res, 200, { brand: await brandManager.refreshBrandStats(body.brandId, { force: body.force === true }), ...brandManager.listBrands(),zernioRefreshError }); return;
          }
          json(res, 400, { code: 'INVALID_BRAND_ACTION' }); return;
        }
        if (url.pathname === '/api/v1/local/connections/monitor') {
          const host=req.headers.host??'', origin=req.headers.origin;
          if(!localAccountCheck||req.socket.localAddress!=='127.0.0.1'||req.socket.remoteAddress!=='127.0.0.1'||!/^127\.0\.0\.1:\d+$/.test(host)||origin!=='http://'+host){json(res,403,{code:'LOCAL_ACCOUNT_CHECK_DISABLED'});return;}
          if(body.channelId&&isLegacyBlockedChannel(body.channelId)){json(res,403,{code:'LEGACY_CHANNEL_BLOCKED_IN_OFFICIAL_MODE'});return;}
          const config = body.intervalMinutes !== undefined
            ? connectionMonitor.setIntervalMinutes(body.intervalMinutes)
            : connectionMonitor.getMonitorConfig();
          const sweep = body.sweepNow === true
            ? await connectionMonitor.sweepConfigured({ channelId: body.channelId ?? null })
            : null;
          json(res, 200, { monitor: config, sweep }); return;
        }
        if (url.pathname === '/api/v1/local/alerts/clear') {
          const host=req.headers.host??'', origin=req.headers.origin;
          if(req.socket.localAddress!=='127.0.0.1'||req.socket.remoteAddress!=='127.0.0.1'||!/^127\.0\.0\.1:\d+$/.test(host)||origin!=='http://'+host){json(res,403,{code:'LOCAL_ONLY'});return;}
          if(body.channelId&&isLegacyBlockedChannel(body.channelId)){json(res,403,{code:'LEGACY_CHANNEL_BLOCKED_IN_OFFICIAL_MODE'});return;}
          if (body.resolvedTtlMs !== undefined) connectionMonitor.alerts.setResolvedTtlMs(body.resolvedTtlMs);
          if (body.clearAll === true) {
            if (!body.channelId || !isKnownChannel(body.channelId)) {json(res,400,{code:'INVALID_CHANNEL'});return;}
            // Scope to the same alerts shown for this brand, including inherited account storage IDs.
            const visible = scopedAlerts({channelId:body.channelId});
            json(res,200,connectionMonitor.alerts.clearByIds(visible.map(a=>a.id)));return;
          }
          json(res, 200, connectionMonitor.alerts.clearResolved(body.channelId ?? null)); return;
        }
        if (url.pathname === '/api/v1/local/account-check') {
          const host=req.headers.host??'', origin=req.headers.origin;
          if(!localAccountCheck||req.socket.localAddress!=='127.0.0.1'||req.socket.remoteAddress!=='127.0.0.1'||!/^127\.0\.0\.1:\d+$/.test(host)||origin!=='http://'+host){json(res,403,{code:'LOCAL_ACCOUNT_CHECK_DISABLED'});return;}
          if(body.channelId&&isLegacyBlockedChannel(body.channelId)){json(res,403,{code:'LEGACY_CHANNEL_BLOCKED_IN_OFFICIAL_MODE'});return;}
          if(body.channelId){session.localAccounts??=persistentAccounts??createLocalAccountStore({fetchImpl:accountFetch});json(res,200,await session.localAccounts(body,brandManager.getKnownChannelIds(demoChannels)));return;}
          json(res,200,await verifyLocalAccount(body,accountFetch));return;
        }
        if (url.pathname.startsWith('/api/v1/ai/')) {
          const aiRes = await aiController.handlePost(url.pathname, body, effectivePrincipal(session.principal));
          if (aiRes) { json(res, aiRes.status, aiRes.body); return; }
        }
        if (url.pathname === '/api/v1/demo/editorial-pilot') {
          if (!body || Object.keys(body).join(',') !== 'confirmed' || body.confirmed !== true) {
            json(res, 400, { code: 'APPROVAL_REQUIRED' }); return;
          }
          const pilot = await runLightweightEditorialPilot();
          json(res, 200, { ...pilot, remoteAction: 'none', persistence: 'memory_only' }); return;
        }
        if (url.pathname === '/api/v1/simulations') {
          json(res, 200, service.simulateBatch(session.principal, body)); return;
        }
        if (url.pathname === '/api/v1/demo/pause') {
          json(res, 200, service.setPause(session.principal, body)); return;
        }
        if (url.pathname === '/api/v1/transfers/init') {
          json(res, 200, service.beginTransferSimulation(session.principal, body)); return;
        }
        if (url.pathname === '/api/v1/transfers/confirm') {
          json(res, 200, service.confirmChunkSimulation(session.principal, body)); return;
        }
        json(res, 404, { code: 'NOT_FOUND' });
      } catch (error) {
        const safeErr = redactErrorObject(error);
        json(res, safeErr.status !== 500 ? safeErr.status : errorStatus(error), {
          code: safeErr.code || 'INVALID_REQUEST',
          ...(error?.code ? {} : { message: redactSecrets(safeErr.message) })
        });
      }
      return;
    }
    if (req.method !== 'GET' || url.search) { json(res, 404, { code: 'NOT_FOUND' }); return; }
    let name;
    try { name = decodeURIComponent(url.pathname); }
    catch { json(res, 400, { code: 'INVALID_PATH' }); return; }
    if (name === '/') name = '/index.html';
    const file = resolve(webRoot, `.${name}`);
    if (!file.startsWith(webRoot + sep) || !types[extname(file)] ||
      name.startsWith('/tests/') || name.startsWith('/scripts/') ||
      (extname(file) === '.json' && !/^\/src\/i18n\/locales\/(?:es|en|vi)\.json$/.test(name)) ||
      (extname(file) === '.svg' && !/^\/assets\/(?:favicon|isotipo|logo-horizontal-dark|logo-horizontal-light|illustration-multichannel|ai-gpt|ai-claude|ai-gemini|ai-muse)\.svg$/.test(name)) ||
      (extname(file) === '.woff2' && name !== '/assets/fonts/geist-variable.woff2')) {
      json(res, 404, { code: 'NOT_FOUND' }); return;
    }
    try {
      const body = await readFile(file);
      res.writeHead(200, { 'content-type': types[extname(file)], 'cache-control': 'no-store' });
      res.end(body);
    } catch { json(res, 404, { code: 'NOT_FOUND' }); }
  });
  server.on('close', () => {
    connectionMonitor.stop();
    void cloudflareTunnelManager?.stop({ reason: 'server_shutdown', drainActive: false }).catch(() => {});
    void museMcpConnector?.stop().catch(() => {});
  });
  server.connectionMonitor = connectionMonitor;
  server.brandManager = brandManager;
  server.officialPublishing = officialPublishing;
  server.zernioPublisher = zernioPublisher;
  server.facebookPublisher = facebookPublisher;
  server.hybridOrchestrator = hybridOrchestrator;
  server.localAgentManager = agentManager;
  server.consensusEngine = consensusEngine;
  server.editorialBatchQueue = editorialBatchQueue;
  server.museMcpConnector = museMcpConnector;
  server.cloudflareTunnelManager = cloudflareTunnelManager;
  server.collectiveOrchestrator = collectiveOrchestrator;
  return server;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!process.argv.includes('--simulation')) throw new Error('DEMO_ONLY_EXPLICIT_FLAG_REQUIRED');
  const port = Number(process.env.PORT ?? 4173);
  const official = process.argv.includes('--local-account-check');
  const publishRequested = process.argv.includes('--local-official-publishing');
  const hybridRequested = process.argv.includes('--local-hybrid-publishing');
  if (publishRequested && (!official || !process.env.MYSQL_URL || !process.env.MR_PUBLISH_OWNER_SECRET ||
      process.env.MR_PUBLISH_OWNER_SECRET.length < 32 || !process.env.MR_PUBLISH_HMAC_KEY ||
      process.env.MR_PUBLISH_HMAC_KEY.length < 32)) throw new Error('PUBLISHER_AUTH_CONFIGURATION_REQUIRED');
  if (hybridRequested && (!official || !process.env.MR_PUBLISH_HMAC_KEY || process.env.MR_PUBLISH_HMAC_KEY.length < 32 ||
      (process.env.MR_PUBLISH_OWNER_SECRET && process.env.MR_PUBLISH_OWNER_SECRET.length < 32))) throw new Error('PUBLISHER_AUTH_CONFIGURATION_REQUIRED');
  const vault = official ? vaultFromEnvironment() : null;
  const ownerSecret = (publishRequested || (hybridRequested && process.env.MR_PUBLISH_OWNER_SECRET))
    ? process.env.MR_PUBLISH_OWNER_SECRET
    : null;
  const idempotencySecret = (publishRequested || hybridRequested) ? process.env.MR_PUBLISH_HMAC_KEY : null;
  delete process.env.MR_PUBLISH_OWNER_SECRET;
  delete process.env.MR_PUBLISH_HMAC_KEY;
  let publishingPool = null;
  if (publishRequested) {
    const mysql = await import('mysql2/promise');
    publishingPool = mysql.createPool({uri:process.env.MYSQL_URL,waitForConnections:true,connectionLimit:5,
      timezone:'Z',dateStrings:true,multipleStatements:false});
  }
  let publisher = null;
  let srv = null;
  if (publishRequested) {
    // Reuse the same encrypted vault and brand routing as the read-only supervisor.
    const routing = {getBrand:id=>srv.brandManager.getBrand(id),listBrands:()=>srv.brandManager.listBrands(),resolveBrandAccount:(id,platform)=>srv.brandManager.resolveBrandAccount(id,platform)};
    publisher = createOfficialPublishing({store:new OfficialPublishingStore(publishingPool),
      brandManager:routing,youtube:createYoutubePublisher({vault}),vault,idempotencySecret});
  }
  srv = createSimulationHttpServer({
    demoOnly: true,
    localAccountCheck: official,
    localCaptionUpload: process.argv.includes('--local-caption-upload'),
    credentialVault: vault,
    autoStartMonitor: official,
    autoStartMuseConnector: official,
    officialPublishing: publisher,
    ownerSecret,
    idempotencySecret
  });
  const shutdown = () => {
    srv.connectionMonitor?.stop();
    Promise.allSettled([
      srv.cloudflareTunnelManager?.stop({ reason: 'process_signal_shutdown', drainActive: true }),
      srv.museMcpConnector?.stop()
    ]).finally(() => {
      srv.close(async () => { await publishingPool?.end(); process.exit(0); });
    });
  };
  if (publisher) {
    const timer=setInterval(()=>void publisher.tick().catch(()=>{}),60000);
    timer.unref();
    srv.on('close',()=>clearInterval(timer));
  }
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  srv.listen(port, '127.0.0.1', () => {
    process.stdout.write(`http://127.0.0.1:${port}\n`);
  });
}
