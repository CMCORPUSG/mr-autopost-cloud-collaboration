// Real Brand & Channel Manager — MR AUTOPOST CLOUD
// Auto-detects real brand identity and statistics from official APIs (YouTube > Facebook > Instagram > TikTok),
// migrates existing vault credentials without re-authentication, supports multi-brand grouping/splitting,
// and never hardcodes private brand seeds or fabricates metrics.

import { createHash, randomBytes } from 'node:crypto';
import {
  ConnectionState,
  SOCIAL_PROVIDERS,
  createDestinationContract,
  verifyDestinationContractDigest
} from '../core/connection-model.js';

const fail = (code, status = 400) => Object.assign(new Error(code), { code, status });
const safeKeyPart = (s) => String(s ?? '').replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 120);
export function providerFamily(platform) {
  if (platform === 'facebook' || platform === 'instagram') return 'meta';
  if (platform === 'youtube') return 'google';
  return String(platform ?? 'unknown');
}
export function accountCredentialKey(brandId, platform, remoteId) {
  return `social-acct:${safeKeyPart(brandId)}:${safeKeyPart(platform)}:${safeKeyPart(remoteId)}`;
}
export function computeGrantFingerprint(platform, row) {
  const material = row?.oauth?.refreshToken || row?.token || null;
  if (!material) return null;
  return createHash('sha256').update(`${providerFamily(platform)}:${material}`, 'utf8').digest('hex').slice(0, 16);
}
const IDENTITY_PRIORITY = ['youtube', 'facebook', 'instagram', 'tiktok'];
const MAX_HISTORY_POINTS = 2400;
const AVATAR_CACHE_TTL_MS = 15 * 60 * 1000;
const MAX_AVATAR_BYTES = 2 * 1024 * 1024;
const STATS_MIN_REFRESH_GAP_MS = 60 * 1000;

const ALLOWED_AVATAR_HOST_PATTERNS = [
  /^yt3\.ggpht\.com$/i,
  /^yt3\.googleusercontent\.com$/i,
  /^graph\.facebook\.com$/i,
  /^[a-z0-9-]+\.fbcdn\.net$/i,
  /^[a-z0-9.-]+\.fbcdn\.net$/i,
  /^[a-z0-9.-]+\.cdninstagram\.com$/i,
  /^[a-z0-9.-]+\.tiktokcdn\.com$/i,
  /^[a-z0-9.-]+\.tiktokcdn-us\.com$/i,
  /^[a-z0-9.-]+\.tiktokcdn-eu\.com$/i,
  /^[a-z0-9.-]+\.tiktokcdn\.com\.cn$/i
];

export function isAllowedAvatarUrl(urlString) {
  if (typeof urlString !== 'string' || !urlString) return false;
  let u;
  try { u = new URL(urlString); } catch { return false; }
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443')) return false;
  return ALLOWED_AVATAR_HOST_PATTERNS.some(re => re.test(u.hostname));
}

function sanitizeName(value) {
  const s = String(value ?? '').trim().replace(/[\x00-\x1f]/g, '');
  if (!s || s.length > 100) return null;
  return s;
}

function computeGrowth(history = []) {
  const valid = history.filter(p => Number.isFinite(p?.followers));
  if (valid.length < 2) return null;
  const first = valid[0];
  const last = valid[valid.length - 1];
  const delta = last.followers - first.followers;
  const percent = first.followers > 0 ? Number(((delta / first.followers) * 100).toFixed(2)) : null;
  return {
    delta,
    percent,
    fromFollowers: first.followers,
    toFollowers: last.followers,
    since: first.at,
    until: last.at,
    points: valid.length
  };
}

function derivePrimaryIdentity(brand) {
  const accounts = brand.accounts ?? [];
  const preferredPlatform = brand.avatarPlatform && IDENTITY_PRIORITY.includes(brand.avatarPlatform)
    ? brand.avatarPlatform
    : null;

  const pickByPriority = () => {
    if (preferredPlatform) {
      const match = accounts.find(a => a.platform === preferredPlatform);
      if (match) return match;
    }
    for (const plat of IDENTITY_PRIORITY) {
      const match = accounts.find(a => a.platform === plat);
      if (match) return match;
    }
    return accounts[0] ?? null;
  };

  const primary = pickByPriority();
  const displayName = brand.customName || primary?.name || brand.name || 'Marca sin nombre';
  const avatarSource = brand.customAvatarUrl
    ? { type: 'custom', url: brand.customAvatarUrl, platform: null, accountId: null }
    : primary?.avatarUrl
      ? { type: 'official', url: primary.avatarUrl, platform: primary.platform, accountId: primary.remoteId }
      : { type: 'none', url: null, platform: primary?.platform ?? null, accountId: primary?.remoteId ?? null };

  return {
    name: displayName,
    primaryPlatform: primary?.platform ?? null,
    avatar: avatarSource
  };
}

export function createBrandChannelManager({
  vault = null,
  connectionMonitor = null,
  fetchImpl = globalThis.fetch,
  now = Date.now
} = {}) {
  const avatarCache = new Map(); // url -> { bytes, contentType, cachedAt }
  const lastBrandRefreshAt = new Map(); // brandId -> ms
  const signingKey = randomBytes(32);
  const issuedContracts = new Map(); // bindingId -> contract
  let state = loadState();

  function loadState() {
    const saved = vault?.get('brands:v1');
    if (saved && typeof saved === 'object' && Array.isArray(saved.brands)) {
      return {
        activeBrandId: saved.activeBrandId ?? saved.brands[0]?.id ?? null,
        migratedFromDemo: Boolean(saved.migratedFromDemo),
        excludedAccounts: Array.isArray(saved.excludedAccounts) ? [...new Set(saved.excludedAccounts.map(String))] : [],
        brands: saved.brands.map(b => ({
          ...b,
          selectedAccounts: b.selectedAccounts && typeof b.selectedAccounts === 'object' ? { ...b.selectedAccounts } : {}
        }))
      };
    }
    return { activeBrandId: null, migratedFromDemo: false, excludedAccounts: [], brands: [] };
  }

  function persistState() {
    if (vault) {
      vault.set('brands:v1', state);
    }
  }

  function nextBrandId() {
    let n = state.brands.length + 1;
    while (state.brands.some(b => b.id === `brand-${n}`)) n++;
    return `brand-${n}`;
  }

  function recordHistoryPoint(acc, profile, atIso) {
    if (!Array.isArray(acc.history)) acc.history = [];
    const followers = Number.isFinite(profile.followers) ? profile.followers : null;
    const posts = Number.isFinite(profile.posts) ? profile.posts : null;
    const views = Number.isFinite(profile.views) ? profile.views : null;
    if (followers === null && posts === null && views === null) return;

    const last = acc.history[acc.history.length - 1];
    const changed = !last || last.followers !== followers || last.posts !== posts || last.views !== views;
    const hourPassed = !last || (Date.parse(atIso) - Date.parse(last.at)) >= 3600_000;
    if (changed || hourPassed) {
      acc.history.push({ at: atIso, followers, posts, views });
      if (acc.history.length > MAX_HISTORY_POINTS) {
        acc.history.splice(0, acc.history.length - MAX_HISTORY_POINTS);
      }
    }
  }

  function upsertAccountIntoBrand(brand, { platform, storageChannelId, credentialRef = null, grantFingerprint = null, profile, verifiedAt, preserveOwnership = false }) {
    const remoteId = String(profile.id);
    const accountKey = `${platform}:${remoteId}`;
    const atIso = profile.updatedAt ?? verifiedAt ?? new Date(now()).toISOString();
    const effectiveCredRef = credentialRef ?? `social:${storageChannelId}:${platform}`;
    let acc = brand.accounts.find(a => a.accountKey === accountKey);
    if (!acc) {
      acc = {
        accountKey,
        platform,
        storageChannelId,
        credentialRef: effectiveCredRef,
        grantFingerprint: grantFingerprint ?? null,
        remoteId,
        name: String(profile.name ?? remoteId),
        username: profile.username ?? null,
        avatarUrl: profile.avatarUrl ?? null,
        followers: Number.isFinite(profile.followers) ? profile.followers : null,
        posts: Number.isFinite(profile.posts) ? profile.posts : null,
        views: Number.isFinite(profile.views) ? profile.views : null,
        updatedAt: atIso,
        history: []
      };
      brand.accounts.push(acc);
    } else {
      if (!preserveOwnership) {
        acc.storageChannelId = storageChannelId;
        acc.credentialRef = effectiveCredRef;
        if (grantFingerprint) acc.grantFingerprint = grantFingerprint;
      } else {
        if (!acc.credentialRef) acc.credentialRef = effectiveCredRef;
        if (!acc.grantFingerprint && grantFingerprint) acc.grantFingerprint = grantFingerprint;
      }
      if (profile.name) acc.name = String(profile.name);
      if (profile.username !== undefined) acc.username = profile.username;
      if (profile.avatarUrl) acc.avatarUrl = profile.avatarUrl;
      acc.followers = Number.isFinite(profile.followers)?profile.followers:null;
      acc.posts = Number.isFinite(profile.posts)?profile.posts:null;
      acc.views = Number.isFinite(profile.views)?profile.views:null;
      acc.updatedAt = atIso;
    }
    recordHistoryPoint(acc, profile, atIso);
    brand.updatedAt = atIso;
    if (!brand.customName) {
      brand.name = derivePrimaryIdentity(brand).name;
    }
    return acc;
  }

  function findAccountBrand(platform, remoteId) {
    const key = `${platform}:${remoteId}`;
    return state.brands.find(b => b.accounts.some(a => a.accountKey === key)) ?? null;
  }

  // Automatic migration of existing vault credentials (social:demo:facebook, instagram, youtube)
  // into the first real brand without asking for credentials again or hardcoding any brand name.
  // Never reassigns an account that was already separated into another brand!
  function syncFromVault({ targetBrandId = null } = {}) {
    if (!vault && !connectionMonitor) return state.brands;
    let dirty = false;

    // 1. Ensure existing accounts have credentialRef & grantFingerprint hydrated from their own vault key.
    for (const brand of state.brands) {
      for (const acc of brand.accounts) {
        if (!acc.credentialRef) {
          acc.credentialRef = `social:${acc.storageChannelId}:${acc.platform}`;
          dirty = true;
        }
        const ownRow = vault?.get(acc.credentialRef) ?? null;
        if (ownRow) {
          const fp = computeGrantFingerprint(acc.platform, ownRow);
          if (fp && acc.grantFingerprint !== fp) { acc.grantFingerprint = fp; dirty = true; }
          const prof = (ownRow.profiles ?? []).find(p => String(p.id) === acc.remoteId);
          if (prof) {
            upsertAccountIntoBrand(brand, {
              platform: acc.platform,
              storageChannelId: acc.storageChannelId,
              credentialRef: acc.credentialRef,
              grantFingerprint: fp,
              profile: prof,
              verifiedAt: ownRow.verifiedAt,
              preserveOwnership: true
            });
            dirty = true;
          }
        }
      }
    }

    // 2. Scan storage channels ('demo' for initial migration + each real brand ID) for newly connected accounts
    const storageChannels = new Set(['demo', ...state.brands.map(b => b.id)]);

    for (const storageCh of storageChannels) {
      for (const platform of SOCIAL_PROVIDERS) {
        const key = `social:${storageCh}:${platform}`;
        const row = vault?.get(key) ?? null;
        if (!row || !Array.isArray(row.accounts) || !row.accounts.length) continue;
        const fp = computeGrantFingerprint(platform, row);

        const profiles = Array.isArray(row.profiles) && row.profiles.length
          ? row.profiles
          : row.accounts.map(a => ({
              platform,
              id: a.id,
              name: a.name,
              username: null,
              avatarUrl: null,
              followers: null,
              posts: null,
              views: null,
              updatedAt: row.verifiedAt ?? null
            }));

        for (const prof of profiles) {
          const acctKey = `${platform}:${prof.id}`;
          if (state.excludedAccounts.includes(acctKey)) continue; // Never rediscover an intentionally disconnected account!
          const existingBrand = findAccountBrand(platform, prof.id);
          if (existingBrand) {
            const existingAcc = existingBrand.accounts.find(a => a.accountKey === `${platform}:${prof.id}`);
            // ONLY update if this vault key is actually the account's own credentialRef; NEVER hijack ownership from another brand!
            if (existingAcc && existingAcc.credentialRef === key) {
              upsertAccountIntoBrand(existingBrand, {
                platform,
                storageChannelId: existingAcc.storageChannelId,
                credentialRef: key,
                grantFingerprint: fp,
                profile: prof,
                verifiedAt: row.verifiedAt,
                preserveOwnership: true
              });
              dirty = true;
            }
            continue;
          }

          // Determine target brand:
          // - If stored under a specific brandId, attach ONLY to that brand.
          // - If stored under legacy 'demo' and not migrated yet (or targetBrandId specified), attach to the first migrated brand.
          // - Never auto-group accounts from different brands by name similarity!
          let brand = null;
          if (storageCh !== 'demo') {
            brand = state.brands.find(b => b.id === storageCh) ?? null;
          } else if (targetBrandId) {
            brand = state.brands.find(b => b.id === targetBrandId) ?? null;
          } else if (!state.migratedFromDemo || state.brands.length === 1) {
            brand = state.brands[0] ?? null;
          }

          if (!brand) {
            const id = storageCh !== 'demo' ? storageCh : nextBrandId();
            const nowIso = new Date(now()).toISOString();
            brand = {
              id,
              name: String(prof.name ?? 'Marca real'),
              customName: null,
              avatarPlatform: 'youtube',
              customAvatarUrl: null,
              selectedAccounts: {},
              accounts: [],
              createdAt: nowIso,
              updatedAt: nowIso
            };
            state.brands.push(brand);
            if (!state.activeBrandId) state.activeBrandId = brand.id;
          }

          upsertAccountIntoBrand(brand, { platform, storageChannelId: storageCh, credentialRef: key, grantFingerprint: fp, profile: prof, verifiedAt: row.verifiedAt });
          dirty = true;
        }
      }
    }

    if (state.brands.length > 0 && !state.migratedFromDemo) {
      state.migratedFromDemo = true;
      dirty = true;
    }

    if (state.brands.length > 0 && !state.brands.some(b => b.id === state.activeBrandId)) {
      state.activeBrandId = state.brands[0].id;
      dirty = true;
    }

    if (dirty) persistState();
    return state.brands;
  }

  function registerConnectionProfile({ channelId, platform, credentialRef = null, profiles = [], verifiedAt = null, explicitConnect = false }) {
    if (!Array.isArray(profiles) || !profiles.length) return null;
    const effectiveCredRef = credentialRef ?? `social:${channelId}:${platform}`;
    const row = vault?.get(effectiveCredRef) ?? null;
    const fp = row ? computeGrantFingerprint(platform, row) : null;

    let brand = state.brands.find(b => b.id === channelId)
      ?? (channelId === 'demo' ? state.brands[0] : null)
      ?? null;

    if (!brand) {
      const id = channelId && channelId !== 'demo' ? channelId : nextBrandId();
      const nowIso = new Date(now()).toISOString();
      brand = {
        id,
        name: String(profiles[0].name ?? 'Marca real'),
        customName: null,
        avatarPlatform: 'youtube',
        customAvatarUrl: null,
        selectedAccounts: {},
        accounts: [],
        createdAt: nowIso,
        updatedAt: nowIso
      };
      state.brands.push(brand);
      state.activeBrandId = brand.id;
    }

    for (const prof of profiles) {
      const acctKey = `${platform}:${prof.id}`;
      if (state.excludedAccounts.includes(acctKey)) {
        if (!explicitConnect) continue; // Automatic sweeps/verify NEVER re-add an intentionally disconnected account!
        state.excludedAccounts = state.excludedAccounts.filter(k => k !== acctKey);
      }
      const alreadyElsewhere = findAccountBrand(platform, prof.id);
      if (alreadyElsewhere) {
        // NEVER re-group or overwrite storageChannelId/credentialRef of an account owned by another brand!
        if (alreadyElsewhere.id !== brand.id) continue;
        const existingAcc = alreadyElsewhere.accounts.find(a => a.accountKey === `${platform}:${prof.id}`);
        if (existingAcc && existingAcc.credentialRef && existingAcc.credentialRef !== effectiveCredRef) {
          // Explicit migration of the SAME remote ID within its existing brand; never delete the old vault entry.
          const cfg = vault?.get('zernio:config:v1');
          const verifiedZernio = explicitConnect && effectiveCredRef === `zernio:${platform}:${prof.id}` &&
            cfg?.apiKey && cfg.accounts?.some(a => a.platform === platform && String(a.id) === String(prof.id) && a.isActive !== false);
          if (!verifiedZernio) continue;
          existingAcc.credentialRef = effectiveCredRef;
          existingAcc.storageChannelId = channelId;
          existingAcc.grantFingerprint = null;
        }
        upsertAccountIntoBrand(alreadyElsewhere, {
          platform,
          storageChannelId: existingAcc?.storageChannelId ?? channelId,
          credentialRef: existingAcc?.credentialRef ?? effectiveCredRef,
          grantFingerprint: fp ?? existingAcc?.grantFingerprint ?? null,
          profile: prof,
          verifiedAt,
          preserveOwnership: true
        });
        continue;
      }
      upsertAccountIntoBrand(brand, {
        platform,
        storageChannelId: channelId,
        credentialRef: effectiveCredRef,
        grantFingerprint: fp,
        profile: prof,
        verifiedAt
      });
    }
    state.migratedFromDemo = true;
    persistState();
    return serializeBrand(brand);
  }

  // Zernio credentials are team-level; individual provider references are bindings, not Meta tokens.
  function zernioSnapshot(acc) {
    if (!String(acc.credentialRef ?? '').startsWith('zernio:')) return null;
    const cfg = vault?.get('zernio:config:v1');
    const remote = cfg?.accounts?.find(a => a.platform === acc.platform && String(a.id) === acc.remoteId && a.isActive !== false);
    const connected = Boolean(cfg?.apiKey && remote && cfg?.verifiedAt);
    const ready = connected && cfg.zeroContentRetention?.active === true && cfg.tempStorageConsent === true && (!remote.effectiveContentRetention || remote.effectiveContentRetention === 'none');
    const state = connected ? (ready ? ConnectionState.CONNECTED : ConnectionState.INSUFFICIENT_PERMISSIONS) : ConnectionState.NOT_CONFIGURED;
    const power = connected ? 'ON' : 'OFF';
    return { state, power, led: { color: ready ? 'green' : connected ? 'amber' : 'gray', animated: false, power, label: ready ? 'Zernio verificado' : connected ? 'Zernio: publicación pendiente de requisitos' : 'Zernio no conectado' },
      capabilities: { read: connected ? 'available' : 'unavailable', publish: ready ? 'available' : 'blocked_policy', stats: 'unknown' }, lastSuccessAt: cfg?.verifiedAt ?? null };
  }

  function serializeBrand(brand) {
    const identity = derivePrimaryIdentity(brand);
    const selectedMap = brand.selectedAccounts && typeof brand.selectedAccounts === 'object' ? brand.selectedAccounts : {};
    const byPlatformCount = new Map();
    for (const acc of brand.accounts) byPlatformCount.set(acc.platform, (byPlatformCount.get(acc.platform) ?? 0) + 1);
    const ambiguousPlatforms = [];
    for (const [plat, count] of byPlatformCount) {
      if (count > 1 && !brand.accounts.some(a => a.platform === plat && a.remoteId === selectedMap[plat])) {
        ambiguousPlatforms.push(plat);
      }
    }
    const enrichedAccounts = brand.accounts.map(acc => {
      const credRef = acc.credentialRef ?? `social:${acc.storageChannelId}:${acc.platform}`;
      const snap = zernioSnapshot(acc) ?? (connectionMonitor
        ? (connectionMonitor.getSnapshotByCredentialRef
            ? connectionMonitor.getSnapshotByCredentialRef(acc.storageChannelId, acc.platform, credRef)
            : connectionMonitor.getOverview(acc.storageChannelId).connections.find(c => c.provider === acc.platform))
        : null);
      const isOnline = snap ? (snap.state === ConnectionState.CONNECTED || snap.state === ConnectionState.EXPIRING) : false;
      const proxyAvatar = acc.avatarUrl && isAllowedAvatarUrl(acc.avatarUrl)
        ? `/api/v1/local/profile-avatar?brandId=${encodeURIComponent(brand.id)}&platform=${encodeURIComponent(acc.platform)}&accountId=${encodeURIComponent(acc.remoteId)}`
        : null;
      const platCount = byPlatformCount.get(acc.platform) ?? 1;
      const isSelectedDestination = platCount === 1 || selectedMap[acc.platform] === acc.remoteId;
      return {
        accountKey: acc.accountKey,
        platform: acc.platform,
        storageChannelId: acc.storageChannelId,
        credentialRef: credRef,
        grantFingerprint: acc.grantFingerprint ?? null,
        sharedGrantRef: acc.sharedGrantRef === true,
        sharedFromBrandId: acc.sharedFromBrandId ?? null,
        remoteId: acc.remoteId,
        name: acc.name,
        username: acc.username ?? null,
        avatarProxyUrl: proxyAvatar,
        hasAvatar: Boolean(proxyAvatar),
        isSelectedDestination,
        followers: Number.isFinite(acc.followers) ? acc.followers : null,
        posts: Number.isFinite(acc.posts) ? acc.posts : null,
        views: Number.isFinite(acc.views) ? acc.views : null,
        growth: computeGrowth(acc.history),
        history: (acc.history ?? []).slice(-MAX_HISTORY_POINTS),
        state: snap?.state ?? ConnectionState.NOT_CONFIGURED,
        power: snap?.power ?? (isOnline ? 'ON' : 'OFF'),
        led: snap?.led ?? { color: 'gray', animated: false, power: 'OFF', label: 'Sin verificar' },
        capabilities: snap?.capabilities ?? { read: 'unknown', publish: 'blocked_policy', stats: 'unknown' },
        lastSyncedAt: snap?.lastSuccessAt ?? acc.updatedAt ?? null
      };
    });

    const primaryAvatarProxy = identity.avatar.type === 'official' && identity.avatar.platform && identity.avatar.accountId
      ? `/api/v1/local/profile-avatar?brandId=${encodeURIComponent(brand.id)}&platform=${encodeURIComponent(identity.avatar.platform)}&accountId=${encodeURIComponent(identity.avatar.accountId)}`
      : null;

    // Count selected publication destinations, not alternate accounts for the same network.
    const destinations = enrichedAccounts.filter(a => a.isSelectedDestination);
    const sumOrNull = field => {
      const vals = destinations.map(a => a[field]).filter(v => Number.isFinite(v));
      return vals.length ? vals.reduce((s, v) => s + v, 0) : null;
    };

    return {
      id: brand.id,
      name: identity.name,
      customName: brand.customName ?? null,
      primaryPlatform: identity.primaryPlatform,
      avatarPlatform: brand.avatarPlatform ?? 'youtube',
      avatarProxyUrl: primaryAvatarProxy,
      selectedAccounts: { ...selectedMap },
      ambiguousPlatforms,
      editorialLanguage: brand.editorialLanguage ?? null,
      timezone: brand.timezone || 'America/Lima',
      youtubeDefaults: {
        madeForKids: Boolean(brand.youtubeDefaults?.madeForKids),
        containsSyntheticMedia: Boolean(brand.youtubeDefaults?.containsSyntheticMedia),
        hasPaidProductPlacement: Boolean(brand.youtubeDefaults?.hasPaidProductPlacement),
        playlistFallbackPolicy: brand.youtubeDefaults?.playlistFallbackPolicy || 'none',
        defaultPlaylistId: brand.youtubeDefaults?.defaultPlaylistId ?? null
      },
      accounts: enrichedAccounts,
      totals: {
        connectedPlatforms: destinations.filter(a => a.power === 'ON').length,
        totalPlatforms: byPlatformCount.size,
        followers: sumOrNull('followers'),
        posts: sumOrNull('posts'),
        views: sumOrNull('views')
      },
      createdAt: brand.createdAt,
      updatedAt: brand.updatedAt
    };
  }

  function listBrands() {
    syncFromVault();
    return {
      activeBrandId: state.activeBrandId,
      migratedFromDemo: state.migratedFromDemo,
      brands: state.brands.map(serializeBrand)
    };
  }

  function getBrand(brandId) {
    syncFromVault();
    const b = state.brands.find(x => x.id === brandId);
    return b ? serializeBrand(b) : null;
  }

  function createBrand({ name, avatarPlatform = 'youtube', editorialLanguage = null, timezone = 'America/Lima' } = {}) {
    const clean = sanitizeName(name);
    if (!clean) throw fail('INVALID_BRAND_NAME', 400);
    const id = nextBrandId();
    const nowIso = new Date(now()).toISOString();
    const brand = {
      id,
      name: clean,
      customName: clean,
      avatarPlatform: IDENTITY_PRIORITY.includes(avatarPlatform) ? avatarPlatform : 'youtube',
      customAvatarUrl: null,
      selectedAccounts: {},
      editorialLanguage: ['es', 'en', 'vi'].includes(editorialLanguage) ? editorialLanguage : null,
      timezone: typeof timezone === 'string' && timezone.trim() ? timezone.trim() : 'America/Lima',
      youtubeDefaults: {
        madeForKids: false,
        containsSyntheticMedia: false,
        hasPaidProductPlacement: false,
        playlistFallbackPolicy: 'none',
        defaultPlaylistId: null
      },
      accounts: [],
      createdAt: nowIso,
      updatedAt: nowIso
    };
    state.brands.push(brand);
    state.activeBrandId = brand.id;
    persistState();
    return serializeBrand(brand);
  }

  function updateBrand({ brandId, name, avatarPlatform, editorialLanguage, timezone, youtubeDefaults } = {}) {
    syncFromVault();
    const brand = state.brands.find(b => b.id === brandId);
    if (!brand) throw fail('BRAND_NOT_FOUND', 404);
    if (name !== undefined) {
      const clean = name === '' || name === null ? null : sanitizeName(name);
      if (name !== '' && name !== null && !clean) throw fail('INVALID_BRAND_NAME', 400);
      brand.customName = clean;
      brand.name = derivePrimaryIdentity(brand).name;
    }
    if (avatarPlatform !== undefined) {
      if (!IDENTITY_PRIORITY.includes(avatarPlatform)) throw fail('INVALID_ACCOUNT_INPUT', 400);
      brand.avatarPlatform = avatarPlatform;
      if (!brand.customName) brand.name = derivePrimaryIdentity(brand).name;
    }
    if (editorialLanguage !== undefined) {
      brand.editorialLanguage = ['es', 'en', 'vi'].includes(editorialLanguage) ? editorialLanguage : null;
    }
    if (timezone !== undefined && typeof timezone === 'string' && timezone.trim()) {
      brand.timezone = timezone.trim().slice(0, 80);
    }
    if (youtubeDefaults && typeof youtubeDefaults === 'object') {
      brand.youtubeDefaults = {
        madeForKids: Boolean(youtubeDefaults.madeForKids ?? brand.youtubeDefaults?.madeForKids),
        containsSyntheticMedia: Boolean(youtubeDefaults.containsSyntheticMedia ?? brand.youtubeDefaults?.containsSyntheticMedia),
        hasPaidProductPlacement: Boolean(youtubeDefaults.hasPaidProductPlacement ?? brand.youtubeDefaults?.hasPaidProductPlacement),
        playlistFallbackPolicy: ['none', 'default_playlist', 'review_piece'].includes(youtubeDefaults.playlistFallbackPolicy)
          ? youtubeDefaults.playlistFallbackPolicy
          : (brand.youtubeDefaults?.playlistFallbackPolicy || 'none'),
        defaultPlaylistId: youtubeDefaults.defaultPlaylistId !== undefined
          ? (youtubeDefaults.defaultPlaylistId ? String(youtubeDefaults.defaultPlaylistId).slice(0, 120) : null)
          : (brand.youtubeDefaults?.defaultPlaylistId ?? null)
      };
    }
    brand.updatedAt = new Date(now()).toISOString();
    persistState();
    return serializeBrand(brand);
  }

  function setActiveBrand(brandId) {
    syncFromVault();
    if (!state.brands.some(b => b.id === brandId)) throw fail('BRAND_NOT_FOUND', 404);
    state.activeBrandId = brandId;
    persistState();
    return { activeBrandId: state.activeBrandId };
  }

  function resolveBrandAccount(brandId, platform, explicitAccountId = null) {
    syncFromVault();
    const brand = state.brands.find(b => b.id === brandId);
    if (!brand) return { status: 'missing', account: null, candidates: [] };
    const members = brand.accounts.filter(a => a.platform === platform);
    if (!members.length) return { status: 'missing', account: null, candidates: [] };
    if (explicitAccountId) {
      const explicit = members.find(a => a.remoteId === String(explicitAccountId));
      return explicit
        ? { status: 'resolved', account: explicit, candidates: members }
        : { status: 'missing', account: null, candidates: members };
    }
    if (members.length === 1) return { status: 'resolved', account: members[0], candidates: members };
    const selectedId = brand.selectedAccounts?.[platform];
    const selected = selectedId ? members.find(a => a.remoteId === selectedId) : null;
    if (selected) return { status: 'resolved', account: selected, candidates: members };
    return { status: 'ambiguous', account: null, candidates: members };
  }

  function selectDestination({ brandId, platform, remoteId } = {}) {
    syncFromVault();
    const brand = state.brands.find(b => b.id === brandId);
    if (!brand) throw fail('BRAND_NOT_FOUND', 404);
    const match = brand.accounts.find(a => a.platform === platform && a.remoteId === String(remoteId));
    if (!match) throw fail('ACCOUNT_NOT_FOUND', 404);
    if (!brand.selectedAccounts || typeof brand.selectedAccounts !== 'object') brand.selectedAccounts = {};
    brand.selectedAccounts[platform] = match.remoteId;
    brand.updatedAt = new Date(now()).toISOString();
    persistState();
    return serializeBrand(brand);
  }

  function hasRealBrands() {
    syncFromVault();
    return state.brands.length > 0;
  }

  function moveAccount({ accountKey, fromBrandId, toBrandId, newBrandName = null } = {}) {
    syncFromVault();
    const fromBrand = state.brands.find(b => b.id === fromBrandId);
    if (!fromBrand) throw fail('BRAND_NOT_FOUND', 404);
    const idx = fromBrand.accounts.findIndex(a => a.accountKey === accountKey);
    if (idx < 0) throw fail('ACCOUNT_NOT_FOUND', 404);

    let toBrand = toBrandId ? state.brands.find(b => b.id === toBrandId) : null;
    if (!toBrand) {
      const clean = sanitizeName(newBrandName) ?? fromBrand.accounts[idx].name;
      const created = createBrand({ name: clean, avatarPlatform: fromBrand.accounts[idx].platform });
      toBrand = state.brands.find(b => b.id === created.id);
    }
    if (fromBrand.id === toBrand.id) return listBrands();

    const [moved] = fromBrand.accounts.splice(idx, 1);
    if (fromBrand.selectedAccounts?.[moved.platform] === moved.remoteId) {
      delete fromBrand.selectedAccounts[moved.platform];
    }

    // Isolate the moved account's own credential into a dedicated per-account vault key so
    // moving into a brand that ALREADY has another account with a different token NEVER overwrites either token!
    if (vault) {
      const oldKey = moved.credentialRef ?? `social:${moved.storageChannelId}:${moved.platform}`;
      const oldRow = vault.get(oldKey);
      if (oldRow) {
        const destKey = accountCredentialKey(toBrand.id, moved.platform, moved.remoteId);
        const movedAccRef = (oldRow.accounts ?? []).find(a => String(a.id) === moved.remoteId) ?? { id: moved.remoteId, name: moved.name };
        const movedProfRef = (oldRow.profiles ?? []).find(p => String(p.id) === moved.remoteId);
        const fp = computeGrantFingerprint(moved.platform, oldRow);
        vault.set(destKey, {
          ...oldRow,
          accounts: [movedAccRef],
          ...(movedProfRef ? { profiles: [movedProfRef] } : {})
        });
        moved.storageChannelId = toBrand.id;
        moved.credentialRef = destKey;
        moved.grantFingerprint = fp;

        const stillReferencedOld = state.brands.some(b =>
          b.accounts.some(a => (a.credentialRef ?? `social:${a.storageChannelId}:${a.platform}`) === oldKey)
        );
        if (!stillReferencedOld && oldKey !== destKey) {
          vault.remove(oldKey);
        } else if (stillReferencedOld && oldKey !== destKey) {
          const remainingAccs = (oldRow.accounts ?? []).filter(a => String(a.id) !== moved.remoteId);
          if (remainingAccs.length > 0) {
            vault.set(oldKey, {
              ...oldRow,
              accounts: remainingAccs,
              ...(Array.isArray(oldRow.profiles) ? { profiles: oldRow.profiles.filter(p => String(p.id) !== moved.remoteId) } : {})
            });
          }
        }
      }
    }

    toBrand.accounts.push(moved);
    const nowIso = new Date(now()).toISOString();
    fromBrand.updatedAt = nowIso;
    toBrand.updatedAt = nowIso;
    if (!fromBrand.customName) fromBrand.name = derivePrimaryIdentity(fromBrand).name;
    if (!toBrand.customName) toBrand.name = derivePrimaryIdentity(toBrand).name;
    persistState();
    return listBrands();
  }

  function findSharedGrantDependents(brandId, platform, remoteId) {
    syncFromVault();
    const brand = state.brands.find(b => b.id === brandId);
    const target = brand?.accounts.find(a => a.platform === platform && a.remoteId === String(remoteId));
    if (!target) return { shared: false, dependents: [] };
    const targetCredRef = target.credentialRef ?? `social:${target.storageChannelId}:${target.platform}`;
    const targetFp = target.grantFingerprint ?? (vault?.get(targetCredRef) ? computeGrantFingerprint(platform, vault.get(targetCredRef)) : null);
    const targetFamily = providerFamily(platform);
    const dependents = [];
    for (const b of state.brands) {
      for (const a of b.accounts) {
        if (b.id === brandId && a.accountKey === target.accountKey) continue;
        // Check cross-platform dependencies within the same provider family (e.g., Facebook <-> Instagram sharing a Meta token!)
        if (providerFamily(a.platform) !== targetFamily) continue;
        const ref = a.credentialRef ?? `social:${a.storageChannelId}:${a.platform}`;
        const fp = a.grantFingerprint ?? (vault?.get(ref) ? computeGrantFingerprint(a.platform, vault.get(ref)) : null);
        if (ref === targetCredRef || (targetFp && fp && fp === targetFp)) {
          dependents.push({ brandId: b.id, brandName: b.name, platform: a.platform, remoteId: a.remoteId, accountName: a.name });
        }
      }
    }
    return { shared: dependents.length > 0, dependents };
  }

  function resolveDestinationContract(brandId, platform, explicitAccountId = null) {
    const resolved = resolveBrandAccount(brandId, platform, explicitAccountId);
    if (resolved.status === 'ambiguous') throw fail('DESTINATION_SELECTION_REQUIRED', 409);
    if (resolved.status !== 'resolved' || !resolved.account) throw fail('ACCOUNT_NOT_FOUND', 404);
    const acc = resolved.account;
    const credRef = acc.credentialRef ?? `social:${acc.storageChannelId}:${acc.platform}`;
    const row = vault?.get(credRef) ?? null;
    const fp = acc.grantFingerprint ?? (row ? computeGrantFingerprint(platform, row) : null);
    const snap = connectionMonitor?.getSnapshotByCredentialRef
      ? connectionMonitor.getSnapshotByCredentialRef(acc.storageChannelId, platform, credRef)
      : null;
    const authorizedScopes = Array.isArray(row?.oauth?.scopes)
      ? row.oauth.scopes
      : (Array.isArray(snap?.permissionsGranted) ? snap.permissionsGranted : []);
    const publishAuthorized = snap?.capabilities?.publish === 'available';
    const expiresAt = row?.oauth?.expiresAt ? new Date(row.oauth.expiresAt).toISOString() : (snap?.expiresAt ?? null);
    const bindingId = `bind_${randomBytes(16).toString('hex')}`;
    const contract = createDestinationContract({
      bindingId,
      brandId,
      platform,
      officialAccountId: acc.remoteId,
      credentialRef: credRef,
      grantFingerprint: fp,
      authorizedScopes,
      publishAuthorized,
      expiresAt,
      capturedAt: new Date(now()).toISOString(),
      signingKey
    });
    if (issuedContracts.size >= 500) issuedContracts.delete(issuedContracts.keys().next().value);
    issuedContracts.set(bindingId, contract);
    return contract;
  }

  function verifyDestinationContract(contract, { requirePublishPermission = false, nowMs = now() } = {}) {
    syncFromVault();
    if (!contract || typeof contract !== 'object' || !contract.bindingId || !issuedContracts.has(contract.bindingId)) {
      return { valid: false, code: 'DESTINATION_CONTRACT_UNAUTHENTICATED', publishAuthorized: false };
    }
    if (!verifyDestinationContractDigest(contract, { signingKey })) {
      return { valid: false, code: 'DESTINATION_CONTRACT_TAMPERED', publishAuthorized: false };
    }
    const brand = state.brands.find(b => b.id === contract.brandId);
    if (!brand) return { valid: false, code: 'BRAND_NOT_FOUND', publishAuthorized: false };
    const acc = brand.accounts.find(a => a.platform === contract.platform && a.remoteId === contract.officialAccountId);
    if (!acc) return { valid: false, code: 'DESTINATION_OWNERSHIP_CHANGED', publishAuthorized: false };
    const currentCredRef = acc.credentialRef ?? `social:${acc.storageChannelId}:${acc.platform}`;
    if (currentCredRef !== contract.credentialRef) {
      return { valid: false, code: 'DESTINATION_AUTHORIZATION_CHANGED', publishAuthorized: false };
    }
    // Always enforce current destination selection (never allow public bypass)
    const currentResolved = resolveBrandAccount(contract.brandId, contract.platform);
    if (currentResolved.status !== 'resolved' || currentResolved.account?.remoteId !== contract.officialAccountId) {
      return { valid: false, code: 'DESTINATION_SELECTION_CHANGED', publishAuthorized: false };
    }
    const row = vault ? vault.get(currentCredRef) : null;
    if (vault && !row?.token) {
      return { valid: false, code: 'DESTINATION_AUTHORIZATION_MISSING', publishAuthorized: false };
    }
    if (row) {
      const currentFp = computeGrantFingerprint(contract.platform, row);
      if (contract.grantFingerprint && currentFp !== contract.grantFingerprint) {
        return { valid: false, code: 'DESTINATION_AUTHORIZATION_CHANGED', publishAuthorized: false };
      }
      if (row.oauth?.expiresAt && row.oauth.expiresAt <= nowMs) {
        return { valid: false, code: 'DESTINATION_TOKEN_EXPIRED', publishAuthorized: false };
      }
    }
    const snap = connectionMonitor?.getSnapshotByCredentialRef
      ? connectionMonitor.getSnapshotByCredentialRef(acc.storageChannelId, contract.platform, currentCredRef)
      : null;
    if (snap) {
      if (snap.state === ConnectionState.EXPIRED || snap.state === ConnectionState.DISCONNECTED || snap.state === ConnectionState.ERROR || snap.monitoringSuspended) {
        return { valid: false, code: 'DESTINATION_CONNECTION_INACTIVE', publishAuthorized: false };
      }
      if (snap.expiresAt && Date.parse(snap.expiresAt) <= nowMs) {
        return { valid: false, code: 'DESTINATION_TOKEN_EXPIRED', publishAuthorized: false };
      }
    }
    const publishAuthorized = snap?.capabilities?.publish === 'available';
    if (requirePublishPermission && !publishAuthorized) {
      return { valid: false, code: 'DESTINATION_PUBLISH_NOT_AUTHORIZED', publishAuthorized: false };
    }
    return {
      valid: true,
      code: 'OK',
      bindingId: contract.bindingId,
      brandId: brand.id,
      officialAccountId: acc.remoteId,
      credentialRef: currentCredRef,
      publishAuthorized
    };
  }

  function detachAccountLocal(brandId, platform, remoteId) {
    syncFromVault();
    const brand = state.brands.find(b => b.id === brandId);
    if (!brand) throw fail('BRAND_NOT_FOUND', 404);
    const idx = brand.accounts.findIndex(a => a.platform === platform && a.remoteId === String(remoteId));
    if (idx < 0) throw fail('ACCOUNT_NOT_FOUND', 404);
    const [removed] = brand.accounts.splice(idx, 1);
    if (brand.selectedAccounts?.[platform] === removed.remoteId) {
      delete brand.selectedAccounts[platform];
    }
    if (removed.sharedGrantRef === true) {
      brand.updatedAt = new Date(now()).toISOString();
      persistState();
      return { detached: true, removedVaultKey: false, unlinkedSharedConnection: true, brand: serializeBrand(brand) };
    }
    // Persist explicit exclusion so sweeps/restarts NEVER rediscover this intentionally disconnected account
    if (!state.excludedAccounts.includes(removed.accountKey)) {
      state.excludedAccounts.push(removed.accountKey);
    }
    const credRef = removed.credentialRef ?? `social:${removed.storageChannelId}:${removed.platform}`;
    const stillUsedBySameKey = state.brands.some(b =>
      b.accounts.some(a => (a.credentialRef ?? `social:${a.storageChannelId}:${a.platform}`) === credRef)
    );
    if (vault && !stillUsedBySameKey) {
      vault.remove(credRef);
    } else if (vault && stillUsedBySameKey) {
      // Prune ONLY the disconnected account from the shared vault row while preserving remaining accounts
      const row = vault.get(credRef);
      if (row && Array.isArray(row.accounts)) {
        const remaining = row.accounts.filter(a => String(a.id) !== removed.remoteId);
        if (remaining.length > 0) {
          vault.set(credRef, {
            ...row,
            accounts: remaining,
            ...(Array.isArray(row.profiles) ? { profiles: row.profiles.filter(p => String(p.id) !== removed.remoteId) } : {})
          });
        }
      }
    }
    brand.updatedAt = new Date(now()).toISOString();
    persistState();
    return { detached: true, removedVaultKey: !stillUsedBySameKey, brand: serializeBrand(brand) };
  }

  function listMonitorTargets() {
    syncFromVault();
    const targets = [];
    for (const brand of state.brands) {
      for (const acc of brand.accounts) {
        const credRef = acc.credentialRef ?? `social:${acc.storageChannelId}:${acc.platform}`;
        if (credRef.startsWith('zernio:')) continue; // Shared provider is verified through Zernio, not native token monitor.
        const selected = brand.accounts.find(a => a.platform === acc.platform && a.remoteId === brand.selectedAccounts?.[acc.platform]);
        if (selected && selected !== acc && zernioSnapshot(selected)?.power === 'ON') continue;
        targets.push({
          brandId: brand.id,
          channelId: acc.storageChannelId,
          provider: acc.platform,
          remoteId: acc.remoteId,
          credentialRef: credRef,
          grantFingerprint: acc.grantFingerprint ?? null
        });
      }
    }
    return targets;
  }

  function propagateSharedGrantUpdate(platform, grantFingerprint, updatedRow) {
    if (!vault || !grantFingerprint || !updatedRow?.token) return 0;
    const fam = providerFamily(platform);
    let updated = 0;
    const seen = new Set();
    for (const brand of state.brands) {
      for (const acc of brand.accounts) {
        if (providerFamily(acc.platform) !== fam) continue;
        const ref = acc.credentialRef ?? `social:${acc.storageChannelId}:${acc.platform}`;
        if (seen.has(ref)) continue;
        seen.add(ref);
        const row = vault.get(ref);
        if (!row) continue;
        const fp = acc.grantFingerprint ?? computeGrantFingerprint(acc.platform, row);
        if (fp === grantFingerprint && row.token !== updatedRow.token) {
          vault.set(ref, {
            ...row,
            token: updatedRow.token,
            ...(updatedRow.oauth ? { oauth: { ...(row.oauth ?? {}), ...updatedRow.oauth } } : {}),
            verifiedAt: updatedRow.verifiedAt ?? row.verifiedAt
          });
          updated++;
        }
      }
    }
    return updated;
  }

  function deleteBrand(brandId) {
    syncFromVault();
    const idx = state.brands.findIndex(b => b.id === brandId);
    if (idx < 0) throw fail('BRAND_NOT_FOUND', 404);
    if (state.brands[idx].accounts.length > 0) {
      throw fail('BRAND_HAS_ACCOUNTS', 400);
    }
    state.brands.splice(idx, 1);
    if (state.activeBrandId === brandId) {
      state.activeBrandId = state.brands[0]?.id ?? null;
    }
    persistState();
    return listBrands();
  }

  function getKnownChannelIds(baseChannels = ['demo']) {
    syncFromVault();
    return [...new Set([...baseChannels, ...state.brands.map(b => b.id)])];
  }

  async function refreshBrandStats(brandId, { force = false } = {}) {
    syncFromVault();
    const brand = state.brands.find(b => b.id === brandId);
    if (!brand) throw fail('BRAND_NOT_FOUND', 404);
    const lastAt = lastBrandRefreshAt.get(brandId) ?? 0;
    if (!force && now() - lastAt < STATS_MIN_REFRESH_GAP_MS) {
      return serializeBrand(brand);
    }
    lastBrandRefreshAt.set(brandId, now());

    const seen = new Set();
    for (const acc of [...brand.accounts]) {
      const credRef = acc.credentialRef ?? `social:${acc.storageChannelId}:${acc.platform}`;
      if (credRef.startsWith('zernio:')) {
        const cfg=vault?.get('zernio:config:v1');
        const profile=cfg?.accounts?.find(a=>a.platform===acc.platform&&String(a.id)===acc.remoteId&&a.isActive!==false);
        if(profile&&cfg?.verifiedAt&&credRef===`zernio:${acc.platform}:${acc.remoteId}`){
          upsertAccountIntoBrand(brand,{platform:acc.platform,storageChannelId:acc.storageChannelId,credentialRef:credRef,grantFingerprint:acc.grantFingerprint??null,profile,verifiedAt:cfg.verifiedAt,preserveOwnership:true});
        }
        continue;
      }
      if(!connectionMonitor)continue;
      const selected = brand.accounts.find(a => a.platform === acc.platform && a.remoteId === brand.selectedAccounts?.[acc.platform]);
      if (selected && selected !== acc && zernioSnapshot(selected)?.power === 'ON') continue;
      if (seen.has(credRef)) continue;
      seen.add(credRef);
      try {
        await connectionMonitor.handleAction({
          action: 'verify',
          channelId: acc.storageChannelId,
          provider: acc.platform,
          credentialRef: credRef
        });
      } catch {
        // Handled and recorded in monitor state & alerts
      }
    }
    persistState();
    syncFromVault();
    return serializeBrand(brand);
  }

  async function fetchSafeAvatar({ brandId, platform, accountId }) {
    syncFromVault();
    const brand = state.brands.find(b => b.id === brandId);
    if (!brand) throw fail('AVATAR_NOT_FOUND', 404);
    const acc = brand.accounts.find(a => a.platform === platform && a.remoteId === accountId);
    if (!acc?.avatarUrl || !isAllowedAvatarUrl(acc.avatarUrl)) throw fail('AVATAR_NOT_FOUND', 404);

    const cached = avatarCache.get(acc.avatarUrl);
    if (cached && cached.cachedAt + AVATAR_CACHE_TTL_MS > now()) {
      return { bytes: cached.bytes, contentType: cached.contentType };
    }

    let response;
    try {
      response = await fetchImpl(acc.avatarUrl, {
        method: 'GET',
        redirect: 'error',
        signal: AbortSignal.timeout(10_000)
      });
    } catch {
      throw fail('AVATAR_UNAVAILABLE', 502);
    }
    if (!response?.ok) throw fail('AVATAR_UNAVAILABLE', 502);
    const contentType = String(response.headers?.get?.('content-type') ?? '').split(';')[0].trim().toLowerCase();
    if (!/^image\/(?:jpeg|jpg|png|webp|gif)$/.test(contentType)) {
      throw fail('AVATAR_INVALID_TYPE', 502);
    }
    const declared=Number(response.headers?.get?.('content-length'));if(Number.isFinite(declared)&&declared>MAX_AVATAR_BYTES)throw fail('AVATAR_TOO_LARGE',502);
    let buf;if(response.body?.getReader){const reader=response.body.getReader(),parts=[];let total=0;try{for(;;){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>MAX_AVATAR_BYTES)throw fail('AVATAR_TOO_LARGE',502);parts.push(Buffer.from(value));}buf=Buffer.concat(parts,total);}finally{await reader.cancel().catch(()=>{});reader.releaseLock();}}else{buf=Buffer.from(await response.arrayBuffer());}
    if (!buf.length || buf.length > MAX_AVATAR_BYTES) throw fail('AVATAR_TOO_LARGE', 502);

    if (avatarCache.size >= 50) avatarCache.delete(avatarCache.keys().next().value);
    avatarCache.set(acc.avatarUrl, { bytes: buf, contentType, cachedAt: now() });
    return { bytes: buf, contentType };
  }

  function linkSharedConnection({ fromBrandId, toBrandId, accountKey } = {}) {
    syncFromVault();
    const fromBrand = state.brands.find(b => b.id === fromBrandId);
    const toBrand = state.brands.find(b => b.id === toBrandId);
    if (!fromBrand || !toBrand) throw fail('BRAND_NOT_FOUND', 404);
    if (fromBrand.id === toBrand.id) throw fail('SAME_BRAND_LINK_FORBIDDEN', 400);
    const src = fromBrand.accounts.find(a => a.accountKey === accountKey);
    if (!src) throw fail('ACCOUNT_NOT_FOUND', 404);
    if (toBrand.accounts.some(a => a.accountKey === accountKey)) {
      return serializeBrand(toBrand);
    }
    const credRef = src.credentialRef ?? `social:${src.storageChannelId}:${src.platform}`;
    toBrand.accounts.push({
      accountKey: src.accountKey,
      platform: src.platform,
      storageChannelId: src.storageChannelId,
      credentialRef: credRef,
      grantFingerprint: src.grantFingerprint ?? null,
      sharedGrantRef: true,
      sharedFromBrandId: fromBrand.id,
      remoteId: src.remoteId,
      name: src.name,
      username: src.username ?? null,
      avatarUrl: src.avatarUrl ?? null,
      followers: src.followers ?? null,
      posts: src.posts ?? null,
      views: src.views ?? null,
      updatedAt: src.updatedAt ?? new Date(now()).toISOString(),
      history: []
    });
    if (!toBrand.customName) toBrand.name = derivePrimaryIdentity(toBrand).name;
    toBrand.updatedAt = new Date(now()).toISOString();
    persistState();
    return serializeBrand(toBrand);
  }

  function unlinkSharedConnection({ brandId, accountKey } = {}) {
    syncFromVault();
    const brand = state.brands.find(b => b.id === brandId);
    if (!brand) throw fail('BRAND_NOT_FOUND', 404);
    const idx = brand.accounts.findIndex(a => a.accountKey === accountKey && a.sharedGrantRef === true);
    if (idx < 0) throw fail('SHARED_LINK_NOT_FOUND', 404);
    const [removed] = brand.accounts.splice(idx, 1);
    if (brand.selectedAccounts?.[removed.platform] === removed.remoteId) {
      delete brand.selectedAccounts[removed.platform];
    }
    brand.updatedAt = new Date(now()).toISOString();
    persistState();
    return serializeBrand(brand);
  }

  function getOverview() {
    const listed = listBrands();
    const uniqueAccounts = new Map();
    for (const b of listed.brands) {
      for (const acc of b.accounts) {
        if (!uniqueAccounts.has(acc.accountKey)) uniqueAccounts.set(acc.accountKey, acc);
      }
    }
    const allUnique = [...uniqueAccounts.values()];
    const sumMetric = (field) => {
      const vals = allUnique.map(a => a[field]).filter(v => Number.isFinite(v));
      return vals.length ? vals.reduce((s, v) => s + v, 0) : null;
    };
    return {
      activeBrandId: listed.activeBrandId,
      totalBrands: listed.brands.length,
      brands: listed.brands,
      totals: {
        connectedAccounts: allUnique.filter(a => a.power === 'ON').length,
        totalAccounts: allUnique.length,
        followers: sumMetric('followers'),
        posts: sumMetric('posts'),
        views: sumMetric('views')
      }
    };
  }

  return {
    syncFromVault,
    registerConnectionProfile,
    listBrands,
    getOverview,
    getBrand,
    createBrand,
    updateBrand,
    setActiveBrand,
    moveAccount,
    linkSharedConnection,
    unlinkSharedConnection,
    selectDestination,
    resolveBrandAccount,
    findSharedGrantDependents,
    resolveDestinationContract,
    verifyDestinationContract,
    detachAccountLocal,
    listMonitorTargets,
    propagateSharedGrantUpdate,
    hasRealBrands,
    deleteBrand,
    getKnownChannelIds,
    refreshBrandStats,
    fetchSafeAvatar
  };
}
