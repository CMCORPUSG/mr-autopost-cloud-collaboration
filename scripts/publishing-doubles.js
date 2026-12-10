// Dobles SOLO PARA PRUEBAS del motor oficial: almacén en memoria con idempotencia, proveedor de YouTube simulado y API de
// subtítulos simulada. No contactan ningún servicio ni se usan fuera de test/ y de los E2E.
export const CHANNEL = 'UC' + 'a'.repeat(22);
export const VIDEO_ID = 'abc12345678';

export function memoryStore() {
  const rows = new Map(), byKey = new Map();
  return {
    rows,
    async approveBatch(items) {
      return { batchId: 'unit-batch', publications: items.map((r) => {
        const old = byKey.get(r.idempotencyKey);
        if (old) { if (old.title !== r.title) throw Object.assign(Error('conflict'), { code: 'IDEMPOTENCY_CONFLICT' }); return { id: old.id, state: old.state, created: false }; }
        const row = { id: '00000000-0000-4000-8000-' + String(rows.size + 1).padStart(12, '0'), brand_id: r.brandId, storage_channel_id: r.storageChannelId, platform: r.platform, format: r.format,
          remote_account_id: r.accountId, content_digest: r.contentDigest, media_bytes: r.mediaBytes, mime_type: r.mimeType, title: r.title, description: r.description,
          scheduled_for: r.scheduledFor, audience_made_for_kids: r.audienceMadeForKids, contains_synthetic_media: r.containsSyntheticMedia, state: 'approved', remote_id: null };
        rows.set(row.id, row); byKey.set(r.idempotencyKey, row);
        return { id: row.id, state: row.state, created: true };
      }) };
    },
    async get(brandId, id) { const r = rows.get(id); return r?.brand_id === brandId ? { ...r } : null; },
    async list(brandId) { return [...rows.values()].filter((r) => r.brand_id === brandId); },
    async change({ brandId, id, from, to, remoteId, errorCode }) {
      const row = rows.get(id);
      if (row.brand_id !== brandId || !from.includes(row.state)) throw Object.assign(Error('conflict'), { code: 'STATE_CONFLICT' });
      row.state = to; row.remote_id = remoteId ?? row.remote_id; row.last_error_code = errorCode ?? null; return { ...row };
    },
    async claimDue() { return null; },
    async deferClaim() {},
  };
}

export function youtubeDouble({ scheduleError = null } = {}) {
  const calls = { begin: 0, transfer: 0, schedule: 0 };
  const evidence = (scheduledFor) => ({ source: 'official_api', remoteId: VIDEO_ID, remoteStatus: 'scheduled', scheduledFor, observedAt: new Date().toISOString() });
  const double = {
    calls, received: null, uploads: [],
    async credential() { return 'unit-access-token-123'; },
    async begin() { calls.begin++; },
    async transfer({ stream }) { calls.transfer++; const parts = []; for await (const c of stream) parts.push(c); double.received = Buffer.concat(parts); double.uploads.push(double.received); return { status: 'transferred', remoteId: VIDEO_ID }; },
    async status() { return { status: 'incomplete', offset: 0 }; },
    async schedule({ scheduledFor }) { calls.schedule++; if (scheduleError) throw Object.assign(Error(scheduleError), { code: scheduleError }); return evidence(scheduledFor); },
    async observe() { return evidence(new Date().toISOString()); },
  };
  return double;
}

export function captionsFetch() {
  const tracks = [];
  const ok = (data) => ({ ok: true, json: async () => data });
  return async (url, options = {}) => {
    const u = new URL(url);
    if (u.pathname.endsWith('/channels')) return ok({ items: [{ id: CHANNEL }] });
    if (u.pathname.endsWith('/videos')) return ok({ items: [{ id: VIDEO_ID, snippet: { channelId: CHANNEL, title: 'prueba' } }] });
    if (u.pathname.endsWith('/captions') && options.method === 'POST') { const language = /"language":"(\w+)"/.exec(String(options.body))?.[1]; const id = 'cap-' + language + tracks.length; tracks.push({ id, snippet: { language, status: 'serving' } }); return ok({ id }); }
    if (u.pathname.endsWith('/captions')) return ok({ items: tracks });
    throw Error('Solicitud no prevista en el doble: ' + u.pathname);
  };
}
