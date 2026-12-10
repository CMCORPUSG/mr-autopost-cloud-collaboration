import { randomBytes } from 'node:crypto';
import { authorizeChannel } from '../core/auth.js';
import { requireThat } from '../core/errors.js';
import {
  AiConnectionManager,
  ChannelAnalyzer,
  CollaborativeBrain,
  EditorialIntelligenceEngine,
  EditorialMemoryEngine,
  InternationalCalendar,
  PROVIDER_CATALOG
} from '../ai/index.js';

/**
 * MR AUTOPOST CLOUD — AI Intelligence HTTP Controller
 *
 * Connects the Gemini Intelligence Engine (providers, connections, channel analyzer,
 * editorial memory, international calendar, script-first editorial planner) to the
 * existing HTTP server with strict session, CSRF, channel authorization, and zero
 * secret exposure. Works with either MySqlAiStore (MariaDB/MySQL) or encrypted
 * in-memory fallback.
 */

export class AiHttpController {
  constructor({
    aiStore = null,
    masterKey = randomBytes(32),
    instanceId = 'default-instance',
    allowNetworkAi = false,
    nowFn = () => new Date()
  } = {}) {
    this.aiStore = aiStore;
    this.instanceId = instanceId;
    this.allowNetworkAi = Boolean(allowNetworkAi);
    this.nowFn = nowFn;
    this.connectionManager = new AiConnectionManager({ masterKey, instanceId, nowFn });
    this.brain = new CollaborativeBrain({
      director: 'gemini',
      connectionManager: aiStore ?? this.connectionManager,
      cacheStore: aiStore,
      nowFn
    });
    this.analyzer = new ChannelAnalyzer({ instanceId, nowFn });
    this.memory = new EditorialMemoryEngine({ instanceId, brain: this.brain, nowFn });
    this.calendar = new InternationalCalendar({ nowFn });
    this.editorial = new EditorialIntelligenceEngine({ brain: this.brain, calendar: this.calendar, nowFn });
  }

  _ensureChannelRegistered(channelId) {
    if (!this.analyzer.channels.has(channelId)) {
      this.analyzer.registerChannel({
        channelId,
        operatorTimezone: 'America/Lima',
        configuredTargetMarkets: ['US', 'MX', 'PE']
      });
    }
  }

  async handleGet(pathname, searchParams, principal) {
    if (pathname === '/api/v1/ai/status') {
      const channelId = searchParams.get('channelId');
      if (!channelId) requireThat(principal.demoAdmin === true, 'FORBIDDEN', 'Global status requires administrator');
      if (channelId) {
        authorizeChannel({ actorId: principal.id, channelId, memberships: principal.memberships, requiredRole: 'viewer' });
      }
      const connections = this.aiStore
        ? await this.aiStore.listConnections({ channelId })
        : this.connectionManager.listConnections({ channelId });
      return {
        status: 200,
        body: {
          mode: this.aiStore ? 'persistent_sql' : 'simulation',
          persistence: this.aiStore ? 'mysql_transactional' : 'memory_only',
          networkAiEnabled: this.allowNetworkAi,
          idle: this.brain.getIdleStatus(),
          providers: Object.values(PROVIDER_CATALOG).map(p => ({
            provider: p.provider,
            adapterStatus: p.adapterStatus,
            apiVersion: p.apiVersion,
            requiresRealCredentials: p.requiresRealCredentials,
            supportedAuthModes: p.supportedAuthModes,
            conditionReason: p.conditionReason ?? null
          })),
          connections,
          remoteAction: 'none'
        }
      };
    }

    if (pathname === '/api/v1/ai/calendar') {
      const channelId = searchParams.get('channelId');
      requireThat(typeof channelId === 'string' && channelId.length > 0, 'INVALID_CHANNEL', 'channelId required');
      authorizeChannel({ actorId: principal.id, channelId, memberships: principal.memberships, requiredRole: 'viewer' });
      const view = searchParams.get('view') ?? 'monthly';
      const year = Number(searchParams.get('year') ?? this.nowFn().getUTCFullYear());
      const month = Number(searchParams.get('month') ?? (this.nowFn().getUTCMonth() + 1));
      const startDate = searchParams.get('startDate') ?? this.nowFn().toISOString().slice(0, 10);
      const marketsParam = searchParams.get('markets');
      const targetMarkets = marketsParam
        ? marketsParam.split(',').map(m => m.trim().toUpperCase()).filter(Boolean)
        : ['US', 'MX', 'PE'];
      const calendarView = this.calendar.getView({ channelId, view, year, month, startDate, targetMarkets });
      return {
        status: 200,
        body: {
          ...calendarView,
          aiTokensConsumed: 0,
          remoteAction: 'none'
        }
      };
    }

    if (pathname === '/api/v1/ai/memory') {
      const channelId = searchParams.get('channelId');
      requireThat(typeof channelId === 'string' && channelId.length > 0, 'INVALID_CHANNEL', 'channelId required');
      authorizeChannel({ actorId: principal.id, channelId, memberships: principal.memberships, requiredRole: 'viewer' });
      const timezone = searchParams.get('timezone') ?? 'America/Lima';
      const exported = this.memory.exportChannelMemory(channelId);
      const digest = this.memory.buildDailyDigest(channelId, { timezone });
      const persistedEntries = this.aiStore ? await this.aiStore.listChannelMemory(channelId) : null;
      return {
        status: 200,
        body: {
          channelId,
          persistence: this.aiStore ? 'mysql_transactional' : 'memory_only',
          memory: exported,
          persistedEntriesCount: persistedEntries ? persistedEntries.length : exported.patterns.length,
          dailyDigest: digest,
          aiTokensConsumed: 0,
          remoteAction: 'none'
        }
      };
    }

    return null;
  }

  async handlePost(pathname, body, principal) {
    if (pathname === '/api/v1/ai/connections') {
      requireThat(body && typeof body === 'object', 'INVALID_REQUEST', 'Request body required');
      const action = body.action ?? 'add';
      if (body.channelId) {
        authorizeChannel({ actorId: principal.id, channelId: body.channelId, memberships: principal.memberships, requiredRole: 'owner' });
      } else {
        requireThat(principal.demoAdmin === true, 'FORBIDDEN', 'Global connection management requires owner/admin');
      }

      if (action === 'revoke') {
        requireThat(typeof body.connectionId === 'string' && body.connectionId.length > 0,
          'INVALID_REQUEST', 'connectionId required');
        const existing = await (this.aiStore ?? this.connectionManager).getConnectionSummary(body.connectionId);
        if (body.channelId) requireThat(existing.allowedChannels?.length === 1 && existing.allowedChannels[0] === body.channelId, 'FORBIDDEN', 'Connection belongs to a different or shared scope');
        const revoked = this.aiStore
          ? await this.aiStore.revokeConnection(body.connectionId)
          : this.connectionManager.revokeConnection(body.connectionId);
        return { status: 200, body: { revoked, remoteAction: 'none' } };
      }

      requireThat(action === 'add', 'INVALID_REQUEST', 'Supported actions: add, revoke');
      const allowedChannels = body.channelId ? [body.channelId] : (body.allowedChannels ?? null);
      // The demo accepts test credentials only, never private keys or a spending consent.
      requireThat(!this.allowNetworkAi && !body.spendAuthorized && Number(body.maxBudgetUsd ?? 0) === 0, 'NETWORK_DISABLED_IN_SIMULATION', 'Live configuration is not supported by this controller');
      requireThat(!body.secret || /^sk-http-test-secret-[0-9]+$/.test(body.secret), 'DEMO_CREDENTIAL_ONLY', 'Use synthetic test credentials only');
      const created = this.aiStore
        ? await this.aiStore.upsertConnection({ ...body, allowedChannels })
        : this.connectionManager.addConnection({ ...body, allowedChannels });
      return { status: 200, body: { connection: created, remoteAction: 'none' } };
    }

    if (pathname === '/api/v1/ai/editorial/plan') {
      requireThat(body && typeof body === 'object', 'INVALID_REQUEST', 'Editorial plan body required');
      const { channelId, theme, focus = '', objective = '', language = 'es', scriptText,
        videos = [], carousels = [], defaultSelectedPlatforms = [], targetDate = null,
        targetMarkets = ['US', 'MX', 'PE'], marketTimezone = 'America/New_York',
        operatorTimezone = 'America/Lima', useAi = false, maxBudgetUsd = 0 } = body;

      requireThat(typeof channelId === 'string' && channelId.length > 0, 'INVALID_CHANNEL', 'channelId required');
      authorizeChannel({ actorId: principal.id, channelId, memberships: principal.memberships, requiredRole: 'editor' });
      if (useAi === true && !this.allowNetworkAi) {
        requireThat(false, 'NETWORK_DISABLED_IN_SIMULATION',
          'Real AI inference requires authorized credentials and allowNetworkAi=true; use useAi=false for deterministic planning');
      }

      const dossier = this.editorial.createDossier({
        channelId, theme, focus, objective, language, scriptText, defaultSelectedPlatforms
      });
      if (Array.isArray(videos) && videos.length > 0) {
        this.editorial.attachVideos(dossier.dossierId, videos);
      }
      if (Array.isArray(carousels) && carousels.length > 0) {
        this.editorial.attachCarousels(dossier.dossierId, carousels);
      }
      const proposals = await this.editorial.generateEditorialProposals(dossier.dossierId, {
        useAi: Boolean(useAi),
        maxBudgetUsd: Number(maxBudgetUsd ?? 0),
        targetDate,
        targetMarkets,
        marketTimezone,
        operatorTimezone
      });
      return {
        status: 200,
        body: {
          ...proposals,
          persistence: this.aiStore ? 'mysql_transactional' : 'memory_only',
          remoteAction: 'none'
        }
      };
    }

    if (pathname === '/api/v1/ai/calendar/recommend') {
      requireThat(body && typeof body === 'object', 'INVALID_REQUEST', 'Calendar recommendation body required');
      const { channelId, date, selectedPlatforms = [], targetMarkets = ['US', 'MX', 'PE'],
        marketTimezone = 'America/New_York', operatorTimezone = 'America/Lima',
        channelThemes = [], observedActiveHoursUtc = [] } = body;
      requireThat(typeof channelId === 'string' && channelId.length > 0, 'INVALID_CHANNEL', 'channelId required');
      authorizeChannel({ actorId: principal.id, channelId, memberships: principal.memberships, requiredRole: 'viewer' });
      const rec = this.calendar.recommendSlots({
        channelId, date, selectedPlatforms, targetMarkets, marketTimezone, operatorTimezone,
        channelThemes, observedActiveHoursUtc
      });
      return { status: 200, body: { ...rec, aiTokensConsumed: 0, remoteAction: 'none' } };
    }

    if (pathname === '/api/v1/ai/metrics') {
      requireThat(body && typeof body === 'object', 'INVALID_REQUEST', 'Metric snapshot body required');
      const { channelId, ...record } = body;
      // Browser-submitted metrics are estimates, never verified platform API observations.
      record.dataOrigin = 'estimate';
      record.metricSource = 'manual_demo';
      requireThat(typeof channelId === 'string' && channelId.length > 0, 'INVALID_CHANNEL', 'channelId required');
      authorizeChannel({ actorId: principal.id, channelId, memberships: principal.memberships, requiredRole: 'editor' });
      this._ensureChannelRegistered(channelId);
      const recorded = this.analyzer.recordPublicationMetrics(channelId, record);
      this.memory.recordOutcome(channelId, record);
      if (this.aiStore) {
        await this.aiStore.recordMetricSnapshot(channelId, record);
      }
      return {
        status: 200,
        body: {
          recorded,
          persistence: this.aiStore ? 'mysql_transactional' : 'memory_only',
          aiTokensConsumed: 0,
          remoteAction: 'none'
        }
      };
    }

    return null;
  }
}
