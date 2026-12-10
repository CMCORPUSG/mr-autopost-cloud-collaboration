// Manifiesto de medios (contrato de Codex: `MediaManifest`). Todo en memoria: se leen trozos con Blob.slice, se descartan
// y solo permanecen el digest, el tamaño y el tipo. No se guardan ni se envían bytes.
import { Sha256, sha256Text } from './sha256.js';
export const DEFAULT_CHUNK = 4 * 1024 * 1024;

/** Trozos para transferir o leer: [{offset, length}]. `startOffset` permite reanudar desde el offset confirmado por el destino. */
export function planChunks(size, chunkSize = DEFAULT_CHUNK, startOffset = 0) {
  if (!Number.isSafeInteger(size) || size < 0) throw new RangeError('size inválido');
  if (!Number.isSafeInteger(chunkSize) || chunkSize < 1) throw new RangeError('chunkSize inválido');
  if (!Number.isSafeInteger(startOffset) || startOffset < 0 || startOffset > size) throw new RangeError('offset fuera de rango');
  const out = [];
  for (let o = startOffset; o < size; o += chunkSize) out.push({ offset: o, length: Math.min(chunkSize, size - o) });
  return out;
}

const TYPES = { mp4: 'video/mp4', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' };
export const mediaTypeOf = (file) => file.type || TYPES[String(file.name ?? '').split('.').pop().toLowerCase()] || 'application/octet-stream';

/** SHA-256 de un File/Blob leyendo un trozo cada vez y cediendo el hilo entre trozos (la UI sigue respondiendo). */
export async function digestFile(file, { chunkSize = DEFAULT_CHUNK, onProgress, signal } = {}) {
  const h = new Sha256();
  for (const { offset, length } of planChunks(file.size, chunkSize)) {
    if (signal?.aborted) throw new DOMException('Cancelado', 'AbortError');
    h.update(new Uint8Array(await file.slice(offset, offset + length).arrayBuffer()));
    onProgress?.(Math.min(file.size, offset + length), file.size);
    await new Promise((r) => setTimeout(r, 0));
  }
  return h.digest();
}

/** Contrato carrusel v1: prefijo, cantidad y diez SHA-256 en orden; sin nombres ni salto final. */
export function combineDigests(digests) {
  if (!Array.isArray(digests) || digests.length !== 10 ||
    !digests.every(digest => /^[a-f0-9]{64}$/.test(digest))) throw new Error('INVALID_CAROUSEL');
  return sha256Text(`mr-autopost:carousel:v1\n${digests.length}\n${digests.join('\n')}`);
}

/** Estado de captions del contrato: 'missing' | 'selected' | 'confirmed'. 'confirmed' exige confirmación humana explícita (no se infiere). */
export const captionsState = (item, confirmed = {}) => Object.fromEntries(['es', 'en'].map((l) => [l, confirmed[l] ? 'confirmed' : item?.srt?.[l] ? 'selected' : 'missing']));

/** Construye el MediaManifest de un archivo. */
export async function buildManifest(file, opts) {
  return { contentDigest: await digestFile(file, opts), mediaType: mediaTypeOf(file), byteCount: file.size };
}

/**
 * Digest del carrusel v1 a partir de las imágenes numeradas: valida cantidad (10) y orden consecutivo 001–010 y delega la
 * fórmula en `combineDigests` (idéntica al backend: `src/core/carousel.js`). El orden lo da el número de la imagen, no el de llegada.
 * @param {{order:number, digest:string}[]} items
 */
export function carouselDigest(items) {
  if (!Array.isArray(items) || items.length !== 10) throw new RangeError('El carrusel necesita exactamente 10 imágenes');
  const sorted = [...items].sort((a, b) => a.order - b.order);
  sorted.forEach((it, i) => { if (it.order !== i + 1) throw new RangeError('Las imágenes deben ser consecutivas desde 001'); });
  for (const it of sorted) if (!/^[a-f0-9]{64}$/.test(it.digest ?? '')) throw new RangeError('Digest individual inválido (SHA-256 hex en minúsculas)');
  return combineDigests(sorted.map((i) => i.digest));
}
