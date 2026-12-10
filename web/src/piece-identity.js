// Identidad por contenido de cada pieza (SHA-256 de sus originales). No guarda bytes: solo huellas, nombre y tamaño.
// `pieceId` depende únicamente de los medios (y su orden en el carrusel); `revision` además de portada, subtítulos y guion.
import { sha256Text } from './sha256.js';

const ROLES = [['cover', 'cover'], ['es', 'subtitle-es'], ['en', 'subtitle-en'], ['script', 'script']];

/** Archivos de cada pieza a partir de los registros del organizador. La clave es la del lote actual (índice o "slides"). */
export function pieceFiles(records = []) {
  const bySlot = new Map(records.filter((r) => r.file).map((r) => [r.slot, r]));
  const extra = (key) => ROLES.map(([slot, role]) => [role, bySlot.get(slot + ':' + key)]).filter(([, r]) => r);
  const pieces = new Map();
  for (const r of records.filter((x) => x.file && (x.slot === 'video' || x.slot === 'carousel-video'))) {
    pieces.set(String(r.index), { format: 'video', files: [['media', r], ...extra(String(r.index))] });
  }
  const slides = records.filter((r) => r.file && r.slot.startsWith('slide:')).sort((a, b) => +a.slot.split(':')[1] - +b.slot.split(':')[1]);
  if (slides.length) pieces.set('slides', { format: 'photos', files: [...slides.map((r) => ['media', r]), ...extra('slides')] });
  return pieces;
}

/** @param hash función (File) => Promise<sha256 hex>; cada archivo se calcula una sola vez. */
export async function buildIdentities(records, hash, onProgress) {
  const pieces = pieceFiles(records), cache = new Map(), out = new Map();
  const total = new Set([...pieces.values()].flatMap((p) => p.files.map(([, r]) => r.file))).size;
  for (const [key, piece] of pieces) {
    const files = [];
    for (const [role, r] of piece.files) {
      if (!cache.has(r.file)) { cache.set(r.file, await hash(r.file)); onProgress?.(cache.size, total); }
      files.push({ role, name: r.original, size: r.file.size, digest: cache.get(r.file) });
    }
    const pieceId = sha256Text('piece:v1\n' + piece.format + '\n' + files.filter((f) => f.role === 'media').map((f) => f.digest).join('\n'));
    const revision = sha256Text('revision:v1\n' + pieceId + '\n' + files.filter((f) => f.role !== 'media').map((f) => f.role + ':' + f.digest).sort().join('\n'));
    out.set(key, { pieceId, revision, files });
  }
  return out;
}
