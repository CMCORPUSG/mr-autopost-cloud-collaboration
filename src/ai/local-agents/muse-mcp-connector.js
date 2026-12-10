// Isolated Muse Custom Connector (MCP Streamable HTTP) — MR AUTOPOST CLOUD
//
// SECURITY & COMPLIANCE GUARANTEES:
// - Dedicated isolated HTTP server bound STRICTLY to 127.0.0.1 by default.
// - NEVER exposes MR AUTOPOST CLOUD's main local server, UI, OAuth, vault, or social publishing routes.
// - NEVER activates a public HTTPS tunnel automatically without explicit owner approval.
// - Authenticates every /mcp request with constant-time Bearer token comparison (stored in encrypted vault).
// - Strictly scoped to editorial requests in the user's configured Muse space.
// - NEVER accesses personal conversations, browser cookies, passwords, or paid APIs.
// - Enforces strict idempotency (never repeats completed pieces/stages) and lease-based claiming.
// - Never declares live Muse automation verified until a real authenticated MCP exchange succeeds.
//
// Official References:
// - Meta Muse Custom Connectors: https://www.meta.com/en-gb/help/superintelligence/1687253048996149/
// - Muse Connector Platform Docs: https://platform.muse.ai/docs
// - Meta Muse Scheduled Tasks: https://www.meta.com/en-gb/help/superintelligence/1484325780075655/

import { createServer } from 'node:http';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { DEFAULT_MUSE_WORKSPACE_URL, validateMuseWorkspaceUrl } from './muse-web-adapter.js';

export const MUSE_MCP_PROTOCOL_VERSION = '2025-03-26';
export const MUSE_CONNECTOR_NAME = 'MR AUTOPOST CLOUD Editorial Connector';
export const MUSE_CONNECTOR_SERVER_NAME = 'mr-autopost-cloud-muse-connector';
export const MUSE_CONNECTOR_VERSION = '1.0.0';
export const DEFAULT_MUSE_CONNECTOR_PORT = 4174;
export const DEFAULT_MUSE_SPACE_NAME = process.env.MUSE_SPACE_NAME || 'MR AUTOPOST CLOUD';
export const DEFAULT_MUSE_LEASE_TTL_MS = 15 * 60_000;

export const MUSE_CONNECTOR_DOCS = Object.freeze({
  customConnectorsUrl: 'https://www.meta.com/en-gb/help/superintelligence/1687253048996149/',
  platformDocsUrl: 'https://platform.muse.ai/docs',
  scheduledTasksUrl: 'https://www.meta.com/en-gb/help/superintelligence/1484325780075655/'
});

export const MUSE_SCHEDULED_TASK_RESEARCH = Object.freeze({
  minimumDocumentedShorthand: '5m',
  defaultLoopInterval: '10m',
  cronSupport: '5-field cron (traducción interna desde lenguaje natural)',
  overlapBehavior: 'Si una ejecución anterior sigue activa, la siguiente se omite (no se encola).',
  lifecycleNote: 'En bucles de chat de Muse, las tareas recurrentes pueden expirar a los 7 días si no se renuevan; verifica el límite exacto en la pestaña Próximas (Upcoming) de muse.ai.',
  sources: [
    MUSE_CONNECTOR_DOCS.scheduledTasksUrl,
    MUSE_CONNECTOR_DOCS.platformDocsUrl
  ]
});

const CONNECTOR_VAULT_KEY = 'local-agents:muse-connector:v1';
const CONNECTOR_CLAIMS_VAULT_KEY = 'local-agents:muse-claims:v1';
const MAX_BODY_BYTES = 256 * 1024;
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 120;
const MAX_CLAIM_HISTORY = 100;
const ALLOWED_NETWORKS = new Set(['facebook', 'instagram', 'youtube', 'tiktok']);

function sha256Hex(value) {
  return createHash('sha256').update(String(value ?? ''), 'utf8').digest('hex');
}

const fail = (code, message, status = 400, extra = {}) =>
  Object.assign(new Error(message || code), { code, status, ...extra });

function generateBearerToken() {
  return `mr_muse_${randomBytes(32).toString('hex')}`;
}

function sameBearer(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string') return false;
  const left = Buffer.from(provided, 'utf8');
  const right = Buffer.from(expected, 'utf8');
  return left.length === right.length && timingSafeEqual(left, right);
}

function maskToken(token) {
  if (typeof token !== 'string' || token.length < 16) return null;
  return `${token.slice(0, 12)}…${token.slice(-4)}`;
}

export function validatePublicConnectorUrl(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  if (raw.length > 500) {
    throw fail('MUSE_CONNECTOR_URL_INVALID', 'La URL pública del conector excede 500 caracteres.', 400);
  }
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw fail('MUSE_CONNECTOR_URL_INVALID', 'Formato de URL HTTPS inválido para el conector de Muse.', 400);
  }
  if (parsed.protocol !== 'https:') {
    throw fail('MUSE_CONNECTOR_HTTPS_REQUIRED', 'El endpoint público del conector de Muse debe usar HTTPS obligatorio.', 400);
  }
  if (parsed.username || parsed.password) {
    throw fail('MUSE_CONNECTOR_SECRET_IN_URL', 'No incluyas credenciales ni tokens dentro de la URL del conector.', 400);
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host.startsWith('10.') ||
    host.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
  ) {
    throw fail(
      'MUSE_CONNECTOR_PUBLIC_HOST_REQUIRED',
      'Meta Muse ejecuta conectores desde su nube y requiere un host HTTPS público (no localhost ni IP privada).',
      400
    );
  }
  // Ensure path ends cleanly at /mcp (or append /mcp if root)
  const cleanPath = parsed.pathname === '/' || !parsed.pathname ? '/mcp' : parsed.pathname.replace(/\/+$/, '');
  parsed.pathname = cleanPath;
  parsed.search = '';
  parsed.hash = '';
  return parsed.href;
}

export const MUSE_MCP_TOOLS = Object.freeze([
  {
    name: 'editorial_list_pending',
    description:
      'Lista los lotes editoriales pendientes de MR AUTOPOST CLOUD que ya completaron YouTube Research y Gemini y están esperando la etapa creativa de Muse. Solo lectura, limitado exclusivamente al espacio editorial configurado.',
    inputSchema: {
      type: 'object',
      properties: {
        channelId: {
          type: 'string',
          description: 'Opcional: filtrar por identificador de canal editorial.'
        }
      },
      additionalProperties: false
    },
    annotations: {
      title: 'Listar lotes editoriales pendientes',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false
    }
  },
  {
    name: 'editorial_claim_pending',
    description:
      'Reclama un lote editorial pendiente (ya investigado por YouTube Research y propuesto por Gemini) para que Muse elabore la mejora creativa en el espacio editorial configurado. Devuelve las piezas pendientes, la investigación de YouTube, la propuesta de Gemini y el esquema JSON obligatorio. Nunca devuelve piezas ya completadas.',
    inputSchema: {
      type: 'object',
      properties: {
        batchId: {
          type: 'string',
          description: 'Opcional: ID del lote a reclamar. Si se omite, reclama el lote pendiente más antiguo.'
        }
      },
      additionalProperties: false
    },
    annotations: {
      title: 'Reclamar lote editorial pendiente',
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false
    }
  },
  {
    name: 'editorial_submit_result',
    description:
      'Envía la respuesta editorial estructurada de Muse para un lote reclamado. MR AUTOPOST CLOUD valida cada pieza, guarda en caché para no repetir consultas y continúa automáticamente con GPT y Claude en segundo plano.',
    inputSchema: {
      type: 'object',
      properties: {
        batchId: {
          type: 'string',
          description: 'Identificador del lote editorial reclamado.'
        },
        claimToken: {
          type: 'string',
          description: 'Obligatorio: token de reclamo activo devuelto por editorial_claim_pending.'
        },
        model: {
          type: 'string',
          description: 'Opcional: nombre del modelo de Muse utilizado (ej. Muse Spark).'
        },
        items: {
          type: 'array',
          description: 'Arreglo de piezas refinadas por Muse, una por cada pieceId recibido.',
          items: {
            type: 'object',
            required: ['pieceId', 'contentSummary', 'copies'],
            properties: {
              pieceId: { type: 'string' },
              contentSummary: { type: 'string' },
              copies: {
                type: 'array',
                items: {
                  type: 'object',
                  required: ['network', 'title', 'description', 'hashtags', 'seoTags', 'keywords', 'hook', 'cta', 'strategy', 'justification', 'category', 'recommendation'],
                  properties: {
                    network: { type: 'string', enum: ['facebook', 'instagram', 'youtube', 'tiktok'] },
                    title: { type: 'string' },
                    description: { type: 'string' },
                    hashtags: { type: 'array', items: { type: 'string' } },
                    seoTags: { type: 'array', items: { type: 'string' } },
                    keywords: { type: 'array', items: { type: 'string' } },
                    hook: { type: 'string' },
                    cta: { type: 'string' },
                    strategy: { type: 'string' },
                    justification: { type: 'string' },
                    category: { type: 'string' },
                    recommendation: { type: 'string' }
                  }
                }
              }
            }
          }
        }
      },
      required: ['batchId', 'claimToken', 'items'],
      additionalProperties: false
    },
    annotations: {
      title: 'Enviar resultado editorial de Muse',
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false
    }
  },
  {
    name: 'editorial_batch_status',
    description:
      'Consulta el progreso real por etapa (YouTube Research -> Gemini -> Muse -> GPT -> Claude) de un lote editorial para confirmar que avanzó automáticamente tras la entrega de Muse.',
    inputSchema: {
      type: 'object',
      properties: {
        batchId: {
          type: 'string',
          description: 'Opcional: ID del lote. Si se omite, consulta el lote más reciente.'
        }
      },
      additionalProperties: false
    },
    annotations: {
      title: 'Consultar estado de lote editorial',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false
    }
  }
]);

export function createMuseMcpConnector({
  editorialBatchQueue,
  collectiveOrchestrator = null,
  vault = null,
  now = Date.now,
  localPort = DEFAULT_MUSE_CONNECTOR_PORT,
  leaseTtlMs = DEFAULT_MUSE_LEASE_TTL_MS,
  workspaceUrl = DEFAULT_MUSE_WORKSPACE_URL,
  workspaceName = DEFAULT_MUSE_SPACE_NAME
} = {}) {
  if (!editorialBatchQueue?.listPendingMuseBatches || !editorialBatchQueue?.submitMuseBatchResponse) {
    throw fail(
      'MUSE_CONNECTOR_QUEUE_REQUIRED',
      'Se requiere editorialBatchQueue compatible para crear el conector MCP de Muse.',
      500
    );
  }

  let config = null;
  let server = null;
  let boundPort = null;
  let startPromise = null;
  const sessions = new Map(); // sessionId -> { createdAtMs, lastSeenAtMs, clientInfo }
  const claims = new Map(); // batchId -> { claimTokenHash, claimedAt, expiresAtMs, initialPieceIds, remainingPieceIds, submittedPieceIds }
  const consumedClaims = new Map(); // claimTokenHash -> { batchId, acceptedPieceIds, payloadHashes, completedAt, partial }
  const expiredClaims = new Map(); // claimTokenHash -> { batchId, expiredAtMs }
  const rateBuckets = new Map(); // ip -> { count, windowStartMs }
  config = loadConfig();
  loadClaimsState();

  function loadClaimsState() {
    const raw = vault?.get?.(CONNECTOR_CLAIMS_VAULT_KEY);
    if (!raw || typeof raw !== 'object') return;
    if (Array.isArray(raw.active)) {
      for (const rec of raw.active) {
        if (rec?.batchId && typeof rec.claimTokenHash === 'string' && Number.isFinite(rec.expiresAtMs)) {
          claims.set(rec.batchId, {
            claimTokenHash: rec.claimTokenHash,
            claimedAt: rec.claimedAt || new Date(now()).toISOString(),
            expiresAtMs: rec.expiresAtMs,
            initialPieceIds: Array.isArray(rec.initialPieceIds) ? [...rec.initialPieceIds] : [],
            remainingPieceIds: Array.isArray(rec.remainingPieceIds) ? [...rec.remainingPieceIds] : [],
            submittedPieceIds: Array.isArray(rec.submittedPieceIds) ? [...rec.submittedPieceIds] : []
          });
        }
      }
    }
    if (Array.isArray(raw.consumed)) {
      for (const rec of raw.consumed.slice(-MAX_CLAIM_HISTORY)) {
        if (typeof rec?.claimTokenHash === 'string' && rec.batchId) {
          consumedClaims.set(rec.claimTokenHash, {
            batchId: rec.batchId,
            acceptedPieceIds: Array.isArray(rec.acceptedPieceIds) ? [...rec.acceptedPieceIds] : [],
            payloadHashes: Array.isArray(rec.payloadHashes) ? [...rec.payloadHashes] : [],
            completedAt: rec.completedAt || null,
            partial: Boolean(rec.partial)
          });
        }
      }
    }
    if (Array.isArray(raw.expired)) {
      for (const rec of raw.expired.slice(-MAX_CLAIM_HISTORY)) {
        if (typeof rec?.claimTokenHash === 'string' && rec.batchId) {
          expiredClaims.set(rec.claimTokenHash, {
            batchId: rec.batchId,
            expiredAtMs: Number(rec.expiredAtMs || 0)
          });
        }
      }
    }
  }

  function saveClaimsState() {
    if (!vault?.set) return;
    const active = [...claims.entries()].map(([batchId, c]) => ({ batchId, ...c }));
    const consumed = [...consumedClaims.entries()].slice(-MAX_CLAIM_HISTORY).map(([claimTokenHash, c]) => ({ claimTokenHash, ...c }));
    const expired = [...expiredClaims.entries()].slice(-MAX_CLAIM_HISTORY).map(([claimTokenHash, c]) => ({ claimTokenHash, ...c }));
    vault.set(CONNECTOR_CLAIMS_VAULT_KEY, { active, consumed, expired });
  }

  function loadConfig() {
    const raw = vault?.get?.(CONNECTOR_VAULT_KEY);
    if (raw && typeof raw === 'object' && typeof raw.bearerToken === 'string' && raw.bearerToken.length >= 24) {
      return {
        connectorId: typeof raw.connectorId === 'string' ? raw.connectorId : randomUUID(),
        connectorName: MUSE_CONNECTOR_NAME,
        workspaceUrl: typeof raw.workspaceUrl === 'string' ? raw.workspaceUrl : workspaceUrl,
        workspaceName: typeof raw.workspaceName === 'string' ? raw.workspaceName : workspaceName,
        bearerToken: raw.bearerToken,
        tokenCreatedAt: typeof raw.tokenCreatedAt === 'string' ? raw.tokenCreatedAt : new Date(now()).toISOString(),
        localPort: Number.isInteger(raw.localPort) ? raw.localPort : localPort,
        publicEndpointUrl: typeof raw.publicEndpointUrl === 'string' ? raw.publicEndpointUrl : null,
        publicEndpointApproved: Boolean(raw.publicEndpointApproved),
        publicEndpointApprovedAt: typeof raw.publicEndpointApprovedAt === 'string' ? raw.publicEndpointApprovedAt : null,
        scheduledIntervalMinutes: Number.isInteger(raw.scheduledIntervalMinutes) ? raw.scheduledIntervalMinutes : 5,
        telemetry: {
          lastInitializeAt: raw.telemetry?.lastInitializeAt ?? null,
          lastClientInfo: raw.telemetry?.lastClientInfo ?? null,
          lastToolsListAt: raw.telemetry?.lastToolsListAt ?? null,
          lastClaimAt: raw.telemetry?.lastClaimAt ?? null,
          lastSubmitAt: raw.telemetry?.lastSubmitAt ?? null,
          lastSubmitBatchId: raw.telemetry?.lastSubmitBatchId ?? null,
          lastSubmitAcceptedCount: Number(raw.telemetry?.lastSubmitAcceptedCount ?? 0),
          totalExchangesVerified: Number(raw.telemetry?.totalExchangesVerified ?? 0)
        }
      };
    }
    const fresh = {
      connectorId: randomUUID(),
      connectorName: MUSE_CONNECTOR_NAME,
      workspaceUrl,
      workspaceName,
      bearerToken: generateBearerToken(),
      tokenCreatedAt: new Date(now()).toISOString(),
      localPort,
      publicEndpointUrl: null,
      publicEndpointApproved: false,
      publicEndpointApprovedAt: null,
      scheduledIntervalMinutes: 5,
      telemetry: {
        lastInitializeAt: null,
        lastClientInfo: null,
        lastToolsListAt: null,
        lastClaimAt: null,
        lastSubmitAt: null,
        lastSubmitBatchId: null,
        lastSubmitAcceptedCount: 0,
        totalExchangesVerified: 0
      }
    };
    saveConfig(fresh);
    return fresh;
  }

  function saveConfig(next = config) {
    config = next;
    if (vault?.set) {
      vault.set(CONNECTOR_VAULT_KEY, config);
    }
  }

  function pruneStaleClaims() {
    const ts = now();
    let changed = false;
    for (const [batchId, claim] of claims) {
      if (claim.expiresAtMs <= ts) {
        expiredClaims.set(claim.claimTokenHash, { batchId, expiredAtMs: claim.expiresAtMs });
        if (expiredClaims.size > MAX_CLAIM_HISTORY) {
          const oldest = expiredClaims.keys().next().value;
          expiredClaims.delete(oldest);
        }
        claims.delete(batchId);
        changed = true;
      }
    }
    if (changed) saveClaimsState();
  }

  function validateSubmitItemsSchema(items, isBrainJob = false) {
    if (!Array.isArray(items) || items.length === 0) {
      throw fail('MUSE_SUBMIT_ITEMS_REQUIRED', 'El parámetro items debe ser un arreglo no vacío de piezas.', 400);
    }
    const seenPieceIds = new Set();
    for (const item of items) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        throw fail('MUSE_SUBMIT_SCHEMA_INVALID', 'Cada elemento de items debe ser un objeto válido.', 400);
      }
      const pieceId = typeof item.pieceId === 'string' ? item.pieceId.trim() : '';
      if (!pieceId) {
        throw fail('MUSE_SUBMIT_SCHEMA_INVALID', 'Cada pieza en items debe incluir un pieceId válido.', 400);
      }
      if (seenPieceIds.has(pieceId)) {
        throw fail('MUSE_DUPLICATE_PIECE_IN_SUBMIT', `El pieceId "${pieceId}" aparece duplicado en la misma entrega.`, 400);
      }
      seenPieceIds.add(pieceId);

      // Strategic Brain Analysis accepts either strategic JSON (summary + keyFindings/recommendations)
      // OR standard contentSummary + copies format.
      if (isBrainJob) {
        const hasStrategic = typeof item.summary === 'string' && item.summary.trim() &&
          ((Array.isArray(item.recommendations) && item.recommendations.length > 0) ||
           (Array.isArray(item.keyFindings) && item.keyFindings.length > 0));
        if (hasStrategic) continue;
      }

      if (typeof item.contentSummary !== 'string' || !item.contentSummary.trim()) {
        throw fail('MUSE_SUBMIT_SCHEMA_INVALID', `La pieza "${pieceId}" requiere contentSummary de texto no vacío.`, 400);
      }
      if (!Array.isArray(item.copies) || item.copies.length === 0) {
        throw fail('MUSE_SUBMIT_SCHEMA_INVALID', `La pieza "${pieceId}" requiere un arreglo copies no vacío.`, 400);
      }
      for (const copy of item.copies) {
        if (!copy || typeof copy !== 'object' || !ALLOWED_NETWORKS.has(copy.network)) {
          throw fail('MUSE_SUBMIT_SCHEMA_INVALID', `Red no válida en copies de la pieza "${pieceId}".`, 400);
        }
        if (typeof copy.title !== 'string' || !copy.title.trim() || typeof copy.description !== 'string' || !copy.description.trim()) {
          throw fail('MUSE_SUBMIT_SCHEMA_INVALID', `La pieza "${pieceId}" requiere title y description válidos para ${copy.network}.`, 400);
        }
        if (!Array.isArray(copy.hashtags) || !Array.isArray(copy.seoTags) || !Array.isArray(copy.keywords)) {
          throw fail('MUSE_SUBMIT_SCHEMA_INVALID', `La pieza "${pieceId}" requiere hashtags, seoTags y keywords como arreglos para ${copy.network}.`, 400);
        }
      }
    }
    return [...seenPieceIds];
  }

  function listAllPendingForMuse(channelId = null) {
    const contentPending = editorialBatchQueue.listPendingMuseBatches(channelId).map((b) => ({
      ...b,
      requestKind: 'content_editorial_batch'
    }));
    const brainPending = (collectiveOrchestrator?.listPendingMuseBrainJobs?.(channelId) ?? []).map((j) => ({
      ...j,
      requestKind: 'strategic_brain_analysis'
    }));
    return [...contentPending, ...brainPending];
  }

  function buildMuseConnectorSetupPrompt() {
    const endpoint = config.publicEndpointApproved && config.publicEndpointUrl
      ? config.publicEndpointUrl
      : 'https://<TU-ENDPOINT-HTTPS-APROBADO>/mcp';
    return [
      `Crea un Custom Connector MCP llamado "${MUSE_CONNECTOR_NAME}" exclusivo para mi espacio "${config.workspaceName}" (${config.workspaceUrl}).`,
      `- Transporte: Remote Streamable HTTP (MCP ${MUSE_MCP_PROTOCOL_VERSION}).`,
      `- Endpoint HTTPS: ${endpoint}`,
      '- Autenticación: Bearer Token (solicítame el token mediante el Secure Credentials Store de Muse; nunca lo guardes en el texto del chat).',
      '- Alcance estricto: ÚNICAMENTE solicitudes editoriales de MR AUTOPOST CLOUD (herramientas editorial_list_pending, editorial_claim_pending, editorial_submit_result y editorial_batch_status).',
      '- Privacidad: nunca accedas a mis conversaciones personales ni mezcles otros proyectos.'
    ].join('\n');
  }

  function buildMuseScheduledTaskPrompt() {
    const minutes = config.scheduledIntervalMinutes || 5;
    return [
      `Crea una tarea programada recurrente cada ${minutes} minutos (o la frecuencia mínima permitida por mi cuenta en Muse) dentro de mi espacio "${config.workspaceName}".`,
      `En cada ejecución usa únicamente el conector "${MUSE_CONNECTOR_NAME}":`,
      '1. Llama UNA sola vez a `editorial_list_pending`. Si devuelve error de conexión o HTTP 530/502/503 (el túnel bajo demanda está apagado porque no hay lotes pendientes), NO reintentes, NO hagas diagnósticos y termina inmediatamente respondiendo solo "Sin lote activo" para no consumir tokens innecesarios.',
      '2. Si `pendingCount === 0`, termina inmediatamente respondiendo solo "Sin lote activo".',
      '3. Si hay lotes pendientes, llama a `editorial_claim_pending` para obtener las piezas ya investigadas por YouTube Research y propuestas por Gemini.',
      '4. Para cada pieza, mejora la creatividad, el gancho inicial, el ángulo narrativo y el atractivo manteniendo estrictamente los hechos de Gemini (sin inventar cifras y sin usar < ni > en YouTube).',
      '5. Llama a `editorial_submit_result` con el `batchId`, el `claimToken` y el arreglo `items` cumpliendo el esquema JSON exacto para que MR AUTOPOST CLOUD continúe automáticamente con GPT y Claude y apague el túnel al terminar.',
      '6. Nunca repitas piezas ya completadas ni consultes conversaciones personales.'
    ].join('\n');
  }

  function getStatus({ includeToken = false } = {}) {
    pruneStaleClaims();
    const pendingContent = editorialBatchQueue.listPendingMuseBatches();
    const pendingBrain = collectiveOrchestrator?.listPendingMuseBrainJobs?.() ?? [];
    const pending = [...pendingContent, ...pendingBrain];
    const activePort = boundPort ?? config.localPort;
    const localUrl = `http://127.0.0.1:${activePort}/mcp`;
    const publicReady = Boolean(config.publicEndpointApproved && config.publicEndpointUrl);
    const liveVerified = Boolean(
      config.telemetry.totalExchangesVerified > 0 && config.telemetry.lastSubmitAt
    );
    const recentlySubmitted = Boolean(
      config.telemetry.lastSubmitAt && (now() - Date.parse(config.telemetry.lastSubmitAt) < 15_000)
    );
    const operationalState = claims.size > 0
      ? 'PROCESANDO'
      : pending.length > 0
        ? (publicReady ? 'DEMANDA' : 'CONECTANDO')
        : recentlySubmitted
          ? 'FINALIZADO'
          : 'REPOSO';

    return {
      connectorId: config.connectorId,
      connectorName: config.connectorName,
      protocol: `mcp-streamable-http-${MUSE_MCP_PROTOCOL_VERSION}`,
      running: Boolean(server && boundPort),
      bindHost: '127.0.0.1',
      localPort: activePort,
      localMcpUrl: localUrl,
      localHealthUrl: `http://127.0.0.1:${activePort}/health`,
      isolatedFromMainApp: true,
      exposedRoutes: ['/mcp', '/health'],
      workspaceUrl: config.workspaceUrl,
      workspaceName: config.workspaceName,
      publicEndpointUrl: config.publicEndpointUrl,
      publicEndpointApproved: config.publicEndpointApproved,
      publicEndpointApprovedAt: config.publicEndpointApprovedAt,
      publicExposureActive: publicReady,
      scheduledIntervalMinutes: config.scheduledIntervalMinutes,
      scheduledTaskResearch: MUSE_SCHEDULED_TASK_RESEARCH,
      tokenMasked: maskToken(config.bearerToken),
      tokenCreatedAt: config.tokenCreatedAt,
      ...(includeToken ? { bearerToken: config.bearerToken } : {}),
      pendingBatchCount: pending.length,
      pendingContentBatchCount: pendingContent.length,
      pendingBrainJobCount: pendingBrain.length,
      pendingPieceCount: pending.reduce((sum, b) => sum + b.pieceCount, 0),
      activeClaims: [...claims.entries()].map(([batchId, c]) => ({
        batchId,
        claimedAt: c.claimedAt,
        expiresAt: new Date(c.expiresAtMs).toISOString(),
        pieceCount: c.remainingPieceIds.length
      })),
      telemetry: { ...config.telemetry },
      operationalState,
      configured: Boolean(config.publicEndpointApproved && config.publicEndpointUrl),
      bearerVerified: Boolean(config.bearerToken && config.publicEndpointApproved),
      revoked: false,
      persistentConfig: true,
      autoRenewalSupported: false,
      nextRealExpiryAt: null,
      verifiableConsumption: {
        observedSubmittedItems: Number(config.telemetry.lastSubmitAcceptedCount || 0),
        observedBatches: Number(config.telemetry.totalExchangesVerified || 0),
        lastSubmitAt: config.telemetry.lastSubmitAt || null,
        providerQuotaVerifiable: false,
        note: 'Meta Muse no expone API oficial de cuota en tiempo real ni webhook externo para pausar su tarea programada cada 5 min; no se declara consumo cero sin evidencia.'
      },
      liveExchangeVerified: liveVerified,
      automationState: liveVerified
        ? 'verified_automatic'
        : publicReady
          ? 'awaiting_first_muse_exchange'
          : 'local_isolated_ready_pending_https_approval',
      docs: MUSE_CONNECTOR_DOCS,
      setupPrompt: buildMuseConnectorSetupPrompt(),
      scheduledTaskPrompt: buildMuseScheduledTaskPrompt()
    };
  }

  function configure({
    publicEndpointUrl = undefined,
    publicEndpointApproved = undefined,
    workspaceUrl: nextWorkspaceUrl = undefined,
    scheduledIntervalMinutes = undefined
  } = {}) {
    const next = { ...config };

    if (nextWorkspaceUrl !== undefined) {
      next.workspaceUrl = validateMuseWorkspaceUrl(nextWorkspaceUrl);
    }

    if (scheduledIntervalMinutes !== undefined) {
      const mins = Number(scheduledIntervalMinutes);
      if (!Number.isInteger(mins) || mins < 1 || mins > 1440) {
        throw fail('MUSE_SCHEDULE_INTERVAL_INVALID', 'La frecuencia debe estar entre 1 y 1440 minutos.', 400);
      }
      next.scheduledIntervalMinutes = mins;
    }

    if (publicEndpointUrl !== undefined) {
      const validated = validatePublicConnectorUrl(publicEndpointUrl);
      if (validated && publicEndpointApproved !== true) {
        throw fail(
          'MUSE_PUBLIC_ENDPOINT_APPROVAL_REQUIRED',
          'Debes aprobar explícitamente la exposición del endpoint HTTPS limitado antes de activarlo para Muse.',
          400
        );
      }
      next.publicEndpointUrl = validated;
      next.publicEndpointApproved = Boolean(validated && publicEndpointApproved === true);
      next.publicEndpointApprovedAt = next.publicEndpointApproved ? new Date(now()).toISOString() : null;
    } else if (publicEndpointApproved === false) {
      next.publicEndpointApproved = false;
      next.publicEndpointApprovedAt = null;
    }

    saveConfig(next);
    return getStatus();
  }

  function rotateToken() {
    const next = {
      ...config,
      bearerToken: generateBearerToken(),
      tokenCreatedAt: new Date(now()).toISOString()
    };
    sessions.clear();
    saveConfig(next);
    return getStatus({ includeToken: true });
  }

  function getBearerTokenForOwner() {
    return {
      bearerToken: config.bearerToken,
      tokenMasked: maskToken(config.bearerToken),
      tokenCreatedAt: config.tokenCreatedAt,
      securityNote: 'Guarda este token únicamente en el Secure Credentials Store de Muse al crear el conector personalizado. Nunca lo pegues en conversaciones públicas.'
    };
  }

  async function executeTool(toolName, args = {}) {
    pruneStaleClaims();
    const safeArgs = args && typeof args === 'object' ? args : {};

    if (toolName === 'editorial_list_pending') {
      const channelId = typeof safeArgs.channelId === 'string' && safeArgs.channelId.trim()
        ? safeArgs.channelId.trim()
        : null;
      const pending = listAllPendingForMuse(channelId);
      return {
        workspaceName: config.workspaceName,
        workspaceUrl: config.workspaceUrl,
        scopePolicy: 'Solo solicitudes editoriales de MR AUTOPOST CLOUD. Prohibido acceder a conversaciones personales.',
        pendingCount: pending.length,
        batches: pending.map((b) => ({
          batchId: b.batchId,
          requestKind: b.requestKind,
          channelId: b.channelId,
          conversationTitle: b.conversationTitle,
          pieceCount: b.pieceCount,
          pieceIds: b.pieceIds,
          pieceLabels: b.pieceLabels,
          claimed: claims.has(b.batchId),
          createdAt: b.createdAt
        }))
      };
    }

    if (toolName === 'editorial_claim_pending') {
      const requestedBatchId = typeof safeArgs.batchId === 'string' && safeArgs.batchId.trim()
        ? safeArgs.batchId.trim()
        : null;
      const pending = listAllPendingForMuse();

      if (requestedBatchId) {
        const existingClaim = claims.get(requestedBatchId);
        if (existingClaim && existingClaim.expiresAtMs > now()) {
          return {
            claimed: false,
            alreadyClaimed: true,
            batchId: requestedBatchId,
            claimExpiresAt: new Date(existingClaim.expiresAtMs).toISOString(),
            pendingCount: pending.length,
            message: 'Este lote ya tiene un reclamo activo vigente; espera a que concluya o venza el lease.'
          };
        }
      }

      const target = requestedBatchId
        ? pending.find((b) => b.batchId === requestedBatchId)
        : pending.find((b) => !claims.has(b.batchId)) || null;

      if (!target) {
        const allActivelyClaimed = !requestedBatchId && pending.length > 0 && pending.every((b) => claims.has(b.batchId));
        if (allActivelyClaimed) {
          return {
            claimed: false,
            alreadyClaimed: true,
            pendingCount: pending.length,
            message: 'Todos los lotes pendientes ya tienen un reclamo activo vigente.'
          };
        }
        return {
          claimed: false,
          pendingCount: 0,
          message: 'No hay lotes editoriales pendientes para Muse en este momento.'
        };
      }

      const isBrainJob = target.requestKind === 'strategic_brain_analysis';
      const payload = isBrainJob
        ? collectiveOrchestrator.getMuseBrainJobPayload(target.batchId)
        : editorialBatchQueue.getMuseBatchJobPayload(target.batchId);
      if (!payload || !payload.items?.length) {
        return {
          claimed: false,
          pendingCount: 0,
          message: 'El lote solicitado ya no tiene piezas pendientes para Muse.'
        };
      }

      const ts = now();
      const claimToken = randomUUID();
      const pieceIds = payload.items.map((it) => String(it.pieceId));
      const claimRecord = {
        claimTokenHash: sha256Hex(claimToken),
        claimedAt: new Date(ts).toISOString(),
        expiresAtMs: ts + leaseTtlMs,
        requestKind: target.requestKind,
        initialPieceIds: [...pieceIds],
        remainingPieceIds: [...pieceIds],
        submittedPieceIds: []
      };
      claims.set(target.batchId, claimRecord);
      saveClaimsState();

      config.telemetry.lastClaimAt = claimRecord.claimedAt;
      saveConfig(config);

      return {
        claimed: true,
        claimToken,
        claimExpiresAt: new Date(claimRecord.expiresAtMs).toISOString(),
        requestKind: target.requestKind,
        otherPendingCount: Math.max(0, pending.length - 1),
        otherPendingBatchIds: pending.filter((b) => b.batchId !== target.batchId).map((b) => b.batchId),
        workspaceName: config.workspaceName,
        workspaceUrl: config.workspaceUrl,
        strictRules: [
          `Opera exclusivamente en el espacio "${config.workspaceName}" (${config.workspaceUrl}).`,
          'Nunca accedas ni hagas referencia a conversaciones personales.',
          'Conserva los hechos verificados de YouTube Research y Gemini sin inventar métricas ni estadísticas.',
          'No uses los caracteres < ni > en títulos o descripciones de YouTube.',
          'Envía el resultado llamando a la herramienta editorial_submit_result con batchId, claimToken y items.'
        ],
        ...payload
      };
    }

    if (toolName === 'editorial_submit_result') {
      const batchId = typeof safeArgs.batchId === 'string' ? safeArgs.batchId.trim() : '';
      if (!batchId) {
        throw fail('MUSE_SUBMIT_BATCH_ID_REQUIRED', 'El parámetro batchId es obligatorio.', 400);
      }

      // Mandatory claimToken check — NEVER allow omitting claimToken!
      const rawClaimToken = typeof safeArgs.claimToken === 'string' ? safeArgs.claimToken.trim() : '';
      if (!rawClaimToken) {
        throw fail('MUSE_CLAIM_TOKEN_REQUIRED', 'El parámetro claimToken es obligatorio para entregar resultados editoriales.', 400);
      }

      const isBrainJob = Boolean(collectiveOrchestrator?.hasBrainJob?.(batchId));
      // Validate payload schema upfront before touching any state
      const submittedPieceIds = validateSubmitItemsSchema(safeArgs.items, isBrainJob);
      const tokenHash = sha256Hex(rawClaimToken);
      const payloadHash = sha256Hex(JSON.stringify(safeArgs.items));

      // Verify target exists
      const currentTarget = isBrainJob
        ? collectiveOrchestrator.getBrainAnalysisJob(batchId)
        : editorialBatchQueue.getBatchStatus(batchId);

      // Check consumed claims first for legitimate idempotent replay vs improper token reuse!
      const consumed = consumedClaims.get(tokenHash);
      if (consumed) {
        if (consumed.batchId !== batchId) {
          throw fail('MUSE_CLAIM_TOKEN_REUSED', 'El claimToken ya fue consumido en otro lote y no puede reutilizarse.', 409);
        }
        const allAlreadyAccepted = submittedPieceIds.every((id) => consumed.acceptedPieceIds.includes(id));
        if (allAlreadyAccepted) {
          // Legitimate idempotent replay: NEVER modify state or counters!
          return {
            ok: true,
            idempotentReplay: true,
            stateModified: false,
            requestKind: isBrainJob ? 'strategic_brain_analysis' : 'content_editorial_batch',
            batchId,
            acceptedIds: [],
            message: 'Entrega idempotente reconocida para el reclamo ya completado. No se modificó el estado ni se repitieron consultas.',
            batchStatus: currentTarget.status,
            progress: currentTarget.progress
          };
        }
        throw fail('MUSE_CLAIM_TOKEN_REUSED', 'El claimToken ya fue consumido y no autoriza piezas adicionales.', 409);
      }

      // Check explicitly expired claim token
      const expired = expiredClaims.get(tokenHash);
      if (expired && expired.batchId === batchId) {
        throw fail('MUSE_CLAIM_EXPIRED', 'El reclamo del lote venció. Reclama nuevamente con editorial_claim_pending.', 409);
      }

      // Require active, unexpired claim for this exact batchId
      const activeClaim = claims.get(batchId);
      if (!activeClaim) {
        throw fail('MUSE_CLAIM_REQUIRED', 'No existe un reclamo activo vigente para este lote. Llama primero a editorial_claim_pending.', 409);
      }

      if (activeClaim.expiresAtMs <= now()) {
        expiredClaims.set(activeClaim.claimTokenHash, { batchId, expiredAtMs: activeClaim.expiresAtMs });
        claims.delete(batchId);
        saveClaimsState();
        throw fail('MUSE_CLAIM_EXPIRED', 'El reclamo del lote venció. Reclama nuevamente con editorial_claim_pending.', 409);
      }

      // Constant-time comparison of claimToken hash
      if (!sameBearer(tokenHash, activeClaim.claimTokenHash)) {
        throw fail('MUSE_CLAIM_TOKEN_MISMATCH', 'El claimToken no coincide con el reclamo activo del lote.', 409);
      }

      // Verify target is genuinely pending for Muse
      if (['cancelled', 'paused', 'completed'].includes(currentTarget.status)) {
        claims.delete(batchId);
        saveClaimsState();
        throw fail('MUSE_BATCH_NOT_PENDING', `La solicitud no está pendiente para Muse (estado actual: ${currentTarget.status}).`, 409);
      }

      // 1. Every submitted pieceId MUST belong to this claim's initialPieceIds
      const unauthorizedIds = submittedPieceIds.filter((id) => !activeClaim.initialPieceIds.includes(id));
      if (unauthorizedIds.length > 0) {
        throw fail(
          'MUSE_UNAUTHORIZED_PIECE_ID',
          `Pieza(s) no autorizadas para este reclamo: ${unauthorizedIds.join(', ')}.`,
          403
        );
      }

      // 2. If ALL submitted pieces were already accepted under THIS active partial claim, return clean idempotent replay!
      const alreadyDoneInActiveClaim = submittedPieceIds.every((id) => activeClaim.submittedPieceIds.includes(id));
      if (alreadyDoneInActiveClaim) {
        return {
          ok: true,
          idempotentReplay: true,
          stateModified: false,
          requestKind: isBrainJob ? 'strategic_brain_analysis' : 'content_editorial_batch',
          batchId,
          acceptedIds: [],
          remainingPieceIds: [...activeClaim.remainingPieceIds],
          message: 'Piezas ya aceptadas previamente dentro de este reclamo. No se modificó el estado.',
          batchStatus: currentTarget.status,
          progress: currentTarget.progress
        };
      }

      // 3. Reject mixed replay + new submission attempting to overwrite already-accepted piece
      const duplicateAlreadySubmitted = submittedPieceIds.filter((id) => activeClaim.submittedPieceIds.includes(id));
      if (duplicateAlreadySubmitted.length > 0) {
        throw fail(
          'MUSE_DUPLICATE_RESULT_FOR_PIECE',
          `La(s) pieza(s) ${duplicateAlreadySubmitted.join(', ')} ya fueron entregadas y no pueden sobrescribirse.`,
          409
        );
      }

      const modelName = typeof safeArgs.model === 'string' && safeArgs.model.trim()
        ? safeArgs.model.trim().slice(0, 80)
        : null;

      if (isBrainJob) {
        if (currentTarget.status !== 'awaiting_muse') {
          throw fail('MUSE_PIECE_NOT_AWAITING', 'Este análisis estratégico ya no está esperando respuesta de Muse AI.', 409);
        }
        const brainSubmitRes = await collectiveOrchestrator.submitMuseBrainResponse({
          jobId: batchId,
          rawItem: safeArgs.items[0],
          model: modelName,
          source: 'muse_custom_connector_mcp'
        });
        const isoNow = new Date(now()).toISOString();
        consumedClaims.set(activeClaim.claimTokenHash, {
          batchId,
          acceptedPieceIds: [...brainSubmitRes.acceptedIds],
          payloadHashes: [payloadHash],
          completedAt: isoNow,
          partial: false
        });
        if (consumedClaims.size > MAX_CLAIM_HISTORY) {
          const oldest = consumedClaims.keys().next().value;
          consumedClaims.delete(oldest);
        }
        claims.delete(batchId);
        saveClaimsState();

        config.telemetry.lastSubmitAt = isoNow;
        config.telemetry.lastSubmitBatchId = batchId;
        config.telemetry.lastSubmitAcceptedCount = brainSubmitRes.acceptedIds.length;
        config.telemetry.totalExchangesVerified = Number(config.telemetry.totalExchangesVerified || 0) + 1;
        saveConfig(config);

        const remainingPending = listAllPendingForMuse();
        return {
          ok: true,
          idempotentReplay: false,
          stateModified: true,
          partialSubmission: false,
          remainingPieceIds: [],
          otherPendingCount: remainingPending.length,
          otherPendingBatchIds: remainingPending.map((b) => b.batchId),
          requestKind: 'strategic_brain_analysis',
          batchId,
          acceptedIds: brainSubmitRes.acceptedIds,
          rejectedItems: [],
          nextStages: ['gpt', 'claude'],
          message: 'Muse validado para análisis estratégico del Cerebro IA. MR AUTOPOST CLOUD continúa automáticamente con GPT → Claude.',
          batchStatus: brainSubmitRes.job.status,
          progress: brainSubmitRes.job.progress
        };
      }

      // 4. Verify every submitted piece is genuinely awaiting Muse right now in the content queue
      const awaitingPieceIds = new Set(
        currentTarget.pieces
          .filter((p) => p.stages?.muse?.status === 'awaiting_user')
          .map((p) => String(p.pieceId))
      );
      const notAwaitingIds = submittedPieceIds.filter((id) => !awaitingPieceIds.has(id));
      if (notAwaitingIds.length > 0) {
        throw fail(
          'MUSE_PIECE_NOT_AWAITING',
          `La(s) pieza(s) ${notAwaitingIds.join(', ')} ya no están pendientes para Muse.`,
          409
        );
      }

      const submitRes = await editorialBatchQueue.submitMuseBatchResponse({
        batchId,
        responseText: JSON.stringify({ items: safeArgs.items }),
        confirmed: true,
        source: 'muse_custom_connector_mcp',
        modelOverride: modelName
      });

      const acceptedSet = new Set(submitRes.acceptedIds.map(String));
      for (const id of acceptedSet) {
        if (!activeClaim.submittedPieceIds.includes(id)) {
          activeClaim.submittedPieceIds.push(id);
        }
      }
      activeClaim.remainingPieceIds = activeClaim.remainingPieceIds.filter((id) => !acceptedSet.has(String(id)));

      const isPartial = activeClaim.remainingPieceIds.length > 0;
      const isoNow = new Date(now()).toISOString();
      if (!isPartial) {
        consumedClaims.set(activeClaim.claimTokenHash, {
          batchId,
          acceptedPieceIds: [...activeClaim.submittedPieceIds],
          payloadHashes: [payloadHash],
          completedAt: isoNow,
          partial: false
        });
        if (consumedClaims.size > MAX_CLAIM_HISTORY) {
          const oldest = consumedClaims.keys().next().value;
          consumedClaims.delete(oldest);
        }
        claims.delete(batchId);
      }
      saveClaimsState();

      config.telemetry.lastSubmitAt = isoNow;
      config.telemetry.lastSubmitBatchId = batchId;
      config.telemetry.lastSubmitAcceptedCount = submitRes.acceptedIds.length;
      config.telemetry.totalExchangesVerified = Number(config.telemetry.totalExchangesVerified || 0) + 1;
      saveConfig(config);

      const remainingPendingAfterSubmit = listAllPendingForMuse();
      return {
        ok: true,
        idempotentReplay: false,
        stateModified: true,
        partialSubmission: isPartial,
        remainingPieceIds: isPartial ? [...activeClaim.remainingPieceIds] : [],
        otherPendingCount: remainingPendingAfterSubmit.length,
        otherPendingBatchIds: remainingPendingAfterSubmit.map((b) => b.batchId),
        requestKind: 'content_editorial_batch',
        batchId,
        acceptedIds: submitRes.acceptedIds,
        rejectedItems: submitRes.rejectedItems,
        nextStages: ['gpt', 'claude'],
        message: isPartial
          ? `Muse validado parcialmente para ${submitRes.acceptedIds.length} pieza(s); restan ${activeClaim.remainingPieceIds.length} pieza(s) en este reclamo.`
          : `Muse validado automáticamente para ${submitRes.acceptedIds.length} pieza(s). MR AUTOPOST CLOUD continúa en segundo plano con GPT → Claude.`,
        batchStatus: submitRes.batch.status,
        progress: submitRes.batch.progress
      };
    }

    if (toolName === 'editorial_batch_status') {
      const batchId = typeof safeArgs.batchId === 'string' && safeArgs.batchId.trim()
        ? safeArgs.batchId.trim()
        : null;
      if (batchId && collectiveOrchestrator?.hasBrainJob?.(batchId)) {
        const job = collectiveOrchestrator.getBrainAnalysisJob(batchId);
        return {
          found: true,
          requestKind: 'strategic_brain_analysis',
          batchId: job.jobId,
          channelId: job.channelId,
          status: job.status,
          message: job.message,
          progress: job.progress,
          stages: Object.fromEntries(
            Object.entries(job.stages).map(([k, v]) => [k, v.status])
          )
        };
      }
      const batch = batchId
        ? editorialBatchQueue.getBatchStatus(batchId)
        : editorialBatchQueue.getLatestBatch();
      if (!batch) {
        const latestBrain = collectiveOrchestrator?.getLatestBrainAnalysisJob?.();
        if (latestBrain) {
          return {
            found: true,
            requestKind: 'strategic_brain_analysis',
            batchId: latestBrain.jobId,
            channelId: latestBrain.channelId,
            status: latestBrain.status,
            message: latestBrain.message,
            progress: latestBrain.progress,
            stages: Object.fromEntries(
              Object.entries(latestBrain.stages).map(([k, v]) => [k, v.status])
            )
          };
        }
        return { found: false, message: 'No hay lotes editoriales registrados.' };
      }
      return {
        found: true,
        requestKind: 'content_editorial_batch',
        batchId: batch.batchId,
        channelId: batch.channelId,
        status: batch.status,
        message: batch.message,
        progress: batch.progress,
        pieces: batch.pieces.map((p) => ({
          pieceId: p.pieceId,
          label: p.label,
          status: p.status,
          currentStage: p.currentStage,
          stages: Object.fromEntries(
            Object.entries(p.stages).map(([k, v]) => [k, v.status])
          )
        }))
      };
    }

    throw fail('MCP_TOOL_NOT_FOUND', `Herramienta MCP no reconocida: ${toolName}`, 404);
  }

  async function handleJsonRpcMessage(msg, reqHeaders = {}) {
    if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
      return {
        status: 400,
        body: { jsonrpc: '2.0', id: msg?.id ?? null, error: { code: -32600, message: 'Invalid JSON-RPC 2.0 request' } }
      };
    }

    const { id, method, params } = msg;
    const isNotification = id === undefined;

    if (method === 'initialize') {
      const sessionId = randomUUID();
      const ts = now();
      const clientInfo = params?.clientInfo && typeof params.clientInfo === 'object'
        ? {
            name: String(params.clientInfo.name ?? 'unknown').slice(0, 80),
            version: String(params.clientInfo.version ?? '').slice(0, 40)
          }
        : null;
      sessions.set(sessionId, { createdAtMs: ts, lastSeenAtMs: ts, clientInfo });
      config.telemetry.lastInitializeAt = new Date(ts).toISOString();
      if (clientInfo) config.telemetry.lastClientInfo = clientInfo;
      saveConfig(config);

      return {
        status: 200,
        headers: { 'mcp-session-id': sessionId },
        body: {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: MUSE_MCP_PROTOCOL_VERSION,
            capabilities: {
              tools: { listChanged: false }
            },
            serverInfo: {
              name: MUSE_CONNECTOR_SERVER_NAME,
              version: MUSE_CONNECTOR_VERSION
            },
            instructions:
              `Conector editorial exclusivo de MR AUTOPOST CLOUD para el espacio "${config.workspaceName}". Usa editorial_list_pending, editorial_claim_pending, editorial_submit_result y editorial_batch_status. Nunca accedas a conversaciones personales.`
          }
        }
      };
    }

    if (method === 'notifications/initialized' || (isNotification && method.startsWith('notifications/'))) {
      const sid = reqHeaders['mcp-session-id'];
      if (sid && sessions.has(sid)) sessions.get(sid).lastSeenAtMs = now();
      return { status: 202, body: null };
    }

    if (method === 'ping') {
      return { status: 200, body: { jsonrpc: '2.0', id, result: {} } };
    }

    if (method === 'tools/list') {
      config.telemetry.lastToolsListAt = new Date(now()).toISOString();
      saveConfig(config);
      return {
        status: 200,
        body: {
          jsonrpc: '2.0',
          id,
          result: {
            tools: MUSE_MCP_TOOLS
          }
        }
      };
    }

    if (method === 'tools/call') {
      const toolName = params?.name;
      const toolArgs = params?.arguments ?? {};
      if (typeof toolName !== 'string' || !toolName) {
        return {
          status: 200,
          body: {
            jsonrpc: '2.0',
            id,
            error: { code: -32602, message: 'Missing tool name in tools/call params.' }
          }
        };
      }
      try {
        const result = await executeTool(toolName, toolArgs);
        return {
          status: 200,
          body: {
            jsonrpc: '2.0',
            id,
            result: {
              content: [{ type: 'text', text: JSON.stringify(result) }],
              structuredContent: result,
              isError: false
            }
          }
        };
      } catch (err) {
        if (err?.code === 'MCP_TOOL_NOT_FOUND') {
          return {
            status: 200,
            body: {
              jsonrpc: '2.0',
              id,
              error: { code: -32601, message: err.message }
            }
          };
        }
        const errorPayload = {
          ok: false,
          code: err?.code || 'TOOL_EXECUTION_ERROR',
          message: err?.message || 'Error ejecutando herramienta editorial.'
        };
        return {
          status: 200,
          body: {
            jsonrpc: '2.0',
            id,
            result: {
              content: [{ type: 'text', text: JSON.stringify(errorPayload) }],
              structuredContent: errorPayload,
              isError: true
            }
          }
        };
      }
    }

    return {
      status: 200,
      body: {
        jsonrpc: '2.0',
        id: id ?? null,
        error: { code: -32601, message: `Method not found: ${method}` }
      }
    };
  }

  function checkRateLimit(remoteIp) {
    const ts = now();
    const key = String(remoteIp || 'unknown');
    let bucket = rateBuckets.get(key);
    if (!bucket || ts - bucket.windowStartMs >= RATE_LIMIT_WINDOW_MS) {
      bucket = { count: 0, windowStartMs: ts };
      rateBuckets.set(key, bucket);
    }
    bucket.count += 1;
    return bucket.count <= RATE_LIMIT_MAX_REQUESTS;
  }

  function authenticateRequest(req) {
    const auth = String(req.headers.authorization || '').trim();
    if (!auth.toLowerCase().startsWith('bearer ')) return false;
    const token = auth.slice(7).trim();
    return sameBearer(token, config.bearerToken);
  }

  async function readJsonBody(req) {
    const ct = String(req.headers['content-type'] || '').toLowerCase();
    if (!ct.startsWith('application/json')) {
      throw fail('UNSUPPORTED_MEDIA_TYPE', 'Content-Type must be application/json', 415);
    }
    let bytes = 0;
    const chunks = [];
    for await (const chunk of req) {
      bytes += chunk.length;
      if (bytes > MAX_BODY_BYTES) {
        throw fail('PAYLOAD_TOO_LARGE', 'Request body exceeds 256 KB limit.', 413);
      }
      chunks.push(chunk);
    }
    try {
      return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      throw fail('INVALID_JSON', 'Invalid JSON body.', 400);
    }
  }

  function sendJson(res, status, value, extraHeaders = {}) {
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'x-robots-tag': 'noindex, nofollow',
      ...extraHeaders
    });
    res.end(value === null ? '' : JSON.stringify(value));
  }

  async function handleHttpRequest(req, res) {
    try {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      if (!checkRateLimit(req.socket?.remoteAddress)) {
        sendJson(res, 429, { code: 'RATE_LIMITED', message: 'Demasiadas solicitudes al conector editorial.' });
        return;
      }

      if (req.method === 'GET' && url.pathname === '/health') {
        // Minimize public metadata on unauthenticated /health while keeping verification compatibility
        sendJson(res, 200, {
          ok: true,
          service: MUSE_CONNECTOR_SERVER_NAME,
          protocol: `mcp-streamable-http-${MUSE_MCP_PROTOCOL_VERSION}`,
          scope: 'editorial_only'
        });
        return;
      }

      if (url.pathname === '/mcp') {
        if (!authenticateRequest(req)) {
          sendJson(
            res,
            401,
            { code: 'UNAUTHORIZED', message: 'Se requiere Authorization: Bearer válido para el conector editorial de Muse.' },
            { 'www-authenticate': 'Bearer realm="MR-AUTOPOST-MUSE-EDITORIAL"' }
          );
          return;
        }

        if (req.method === 'DELETE') {
          const sid = req.headers['mcp-session-id'];
          if (sid) sessions.delete(sid);
          res.writeHead(204, { 'cache-control': 'no-store' });
          res.end();
          return;
        }

        if (req.method === 'GET') {
          sendJson(res, 405, {
            code: 'SSE_STREAM_NOT_REQUIRED',
            message: 'Este conector MCP Streamable HTTP opera por solicitudes POST /mcp (JSON-RPC 2.0).'
          }, { allow: 'POST, DELETE' });
          return;
        }

        if (req.method === 'POST') {
          const body = await readJsonBody(req);
          const result = await handleJsonRpcMessage(body, req.headers);
          if (result.status === 202) {
            res.writeHead(202, { 'cache-control': 'no-store', ...(result.headers || {}) });
            res.end();
            return;
          }
          sendJson(res, result.status, result.body, result.headers || {});
          return;
        }

        sendJson(res, 405, { code: 'METHOD_NOT_ALLOWED' }, { allow: 'POST, DELETE' });
        return;
      }

      // Strictly isolated: reject any route outside /mcp and /health!
      sendJson(res, 404, {
        code: 'MUSE_CONNECTOR_ROUTE_NOT_FOUND',
        message: 'Este servidor aislado expone únicamente /mcp y /health para solicitudes editoriales de Muse.'
      });
    } catch (err) {
      sendJson(res, err?.status || 500, {
        code: err?.code || 'MUSE_CONNECTOR_ERROR',
        message: err?.message || 'Error interno en el conector editorial de Muse.'
      });
    }
  }

  async function start({ port = config.localPort } = {}) {
    if (server && boundPort) return { port: boundPort, url: `http://127.0.0.1:${boundPort}/mcp` };
    if (startPromise) return startPromise;
    startPromise = (async () => {
      const srv = createServer((req, res) => { void handleHttpRequest(req, res); });
      await new Promise((resolvePromise, reject) => {
        srv.once('error', reject);
        srv.listen(port, '127.0.0.1', () => {
          srv.removeListener('error', reject);
          resolvePromise();
        });
      });
      server = srv;
      boundPort = srv.address().port;
      return { port: boundPort, url: `http://127.0.0.1:${boundPort}/mcp` };
    })().finally(() => {
      startPromise = null;
    });
    return startPromise;
  }

  async function stop() {
    if (startPromise) {
      await startPromise.catch(() => {});
    }
    if (!server) return;
    const srv = server;
    server = null;
    boundPort = null;
    srv.closeIdleConnections?.();
    await new Promise((resolvePromise) => srv.close(() => resolvePromise()));
  }

  return {
    start,
    stop,
    getStatus,
    configure,
    rotateToken,
    getBearerTokenForOwner,
    handleJsonRpcMessage,
    executeTool
  };
}
