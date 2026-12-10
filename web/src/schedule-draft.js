// Borrador durable del Cronograma: SOLO metadatos, huellas SHA-256, destinos, horarios y textos editoriales propuestos.
// Nunca guarda archivos, guiones, subtítulos ni credenciales. Todo se indexa por la huella de la pieza (no por el orden de
// carga ni por nombre/tamaño). Para recuperarlo hay que volver a elegir exactamente los mismos originales.
const KEY = (id) => 'mr-autopost-schedule-draft-v1:' + id;
const MAX_CHARS = 200000;
const COPY_KEYS = ['title', 'description', 'hashtags', 'hook', 'cta', 'keywords', 'seoTags', 'strategy', 'justification', 'category', 'provider', 'network', 'visualFrames'];
const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o?.[k] !== undefined).map((k) => [k, o[k]]));
const splitRow = (id) => { const i = id.lastIndexOf('-'); return [id.slice(0, i), id.slice(i + 1)]; };
/** Cambia la clave de pieza de un id de fila "pieza-red". */
const rekeyRows = (entries, map) => entries.flatMap(([id, v]) => { const [k, net] = splitRow(id); return map.has(k) ? [[map.get(k) + '-' + net, v]] : []; });

export function serializeDraft({ channelId, date, identities = new Map(), platforms = new Map(), copies = new Map(), edits = new Map(), now = Date.now() }) {
  const ids = new Map([...identities].map(([key, p]) => [key, p.pieceId]));
  return {
    version: 2, channelId, date, savedAt: new Date(now).toISOString(),
    pieces: [...identities.values()].map((p) => ({ pieceId: p.pieceId, revision: p.revision, files: p.files.map((f) => pick(f, ['role', 'name', 'size', 'digest'])) })),
    platforms: [...platforms].flatMap(([k, v]) => (ids.has(k) ? [[ids.get(k), [...v]]] : [])),
    copies: rekeyRows([...copies].map(([k, v]) => [k, pick(v, COPY_KEYS)]), ids),
    edits: rekeyRows([...edits].map(([k, v]) => [k, pick(v, ['time', 'date', 'immediate', 'visibility', 'playlistId', 'excluded', 'title', 'description', 'hashtags'])]), ids),
  };
}
export function saveDraft(storage, draft) {
  const text = JSON.stringify(draft);
  if (text.length > MAX_CHARS) throw Error('DRAFT_TOO_LARGE');
  storage.setItem(KEY(draft.channelId), text);
}
/** Devuelve el borrador, `{outdated:true}` si es de un formato sin huellas (hay que revisar de nuevo), o null. */
export function loadDraft(storage, channelId) {
  try {
    const d = JSON.parse(storage.getItem(KEY(channelId)) ?? 'null');
    if (!d || d.channelId !== channelId) return null;
    if (d.version !== 2) return { outdated: true, channelId };
    return ['pieces', 'platforms', 'copies', 'edits'].every((k) => Array.isArray(d[k])) ? d : null;
  } catch { return null; }
}
export const deleteDraft = (storage, channelId) => storage.removeItem(KEY(channelId));
/** Comparación exacta por huella: ni faltan, ni sobran, ni cambió portada/subtítulo/guion. */
export function relinkDraft(draft, identities = new Map()) {
  const current = new Map([...identities].map(([key, p]) => [p.pieceId, { key, ...p }]));
  const missing = [], changed = [];
  for (const p of draft.pieces ?? []) {
    const now = current.get(p.pieceId);
    if (!now) missing.push(p.files.find((f) => f.role === 'media')?.name ?? p.pieceId.slice(0, 8));
    else if (now.revision !== p.revision) changed.push(now.files.find((f) => f.role === 'media')?.name ?? p.pieceId.slice(0, 8));
  }
  const saved = new Set((draft.pieces ?? []).map((p) => p.pieceId));
  const extra = [...current.values()].filter((p) => !saved.has(p.pieceId)).map((p) => p.files[0].name);
  return { complete: !draft.outdated && !missing.length && !changed.length && !extra.length, missing, changed, extra };
}
/** Traduce el borrador a las claves del lote actual (aunque los archivos se hayan elegido en otro orden). */
export function restoreMaps(draft, identities) {
  const keys = new Map([...identities].map(([key, p]) => [p.pieceId, key]));
  return {
    platforms: new Map(draft.platforms.flatMap(([id, v]) => (keys.has(id) ? [[keys.get(id), v]] : []))),
    copies: new Map(rekeyRows(draft.copies, keys)),
    edits: new Map(rekeyRows(draft.edits, keys)),
  };
}
