// Inspección local, ligera y acotada de un MP4: solo lee cabeceras de cajas y el contenedor `moov` (≤ 8 MB) con Blob.slice,
// en memoria, sin blob URL, sin recodificar y sin guardar nada. Devuelve números/cadenas, nunca bytes.
// Si algo no se puede determinar, `verificable` es false y el destino pasa a "requiere acción" (decisión del integrador).
const MAX_MOOV = 8 * 1024 * 1024, MAX_BOXES = 256, MAX_DEPTH = 8;
const ascii = (b, o) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
const rd = async (file, off, len) => new Uint8Array(await file.slice(off, Math.min(file.size, off + len)).arrayBuffer());

/** Itera las cajas hijas de [start, end) dentro de `b` (DataView sobre el buffer). */
function* boxes(b, dv, start, end) {
  let o = start, n = 0;
  while (o + 8 <= end && n++ < MAX_BOXES) {
    let size = dv.getUint32(o), head = 8;
    if (size === 1) { if (o + 16 > end) return; size = Number(dv.getBigUint64(o + 8)); head = 16; } else if (size === 0) size = end - o;
    if (size < head || o + size > end) return; // caja corrupta o truncada
    yield { type: ascii(b, o + 4), start: o + head, end: o + size };
    o += size;
  }
}
const find = (b, dv, s, e, type) => { for (const x of boxes(b, dv, s, e)) if (x.type === type) return x; return null; };

function parseTrak(b, dv, trak) {
  const out = { kind: null, codec: null, width: null, height: null };
  const tkhd = find(b, dv, trak.start, trak.end, 'tkhd');
  if (tkhd && tkhd.end - tkhd.start >= 84) { out.width = dv.getUint32(tkhd.end - 8) / 65536; out.height = dv.getUint32(tkhd.end - 4) / 65536; }
  const mdia = find(b, dv, trak.start, trak.end, 'mdia');
  if (!mdia) return out;
  const hdlr = find(b, dv, mdia.start, mdia.end, 'hdlr');
  if (hdlr && hdlr.end - hdlr.start >= 12) out.kind = ascii(b, hdlr.start + 8);
  const minf = find(b, dv, mdia.start, mdia.end, 'minf'), stbl = minf && find(b, dv, minf.start, minf.end, 'stbl'), stsd = stbl && find(b, dv, stbl.start, stbl.end, 'stsd');
  if (stsd && stsd.end - stsd.start >= 16) out.codec = ascii(b, stsd.start + 12); // 4 (ver/flags) + 4 (n) + 4 (tamaño de la entrada) → fourcc
  return out;
}

/** @returns {Promise<{verificable:boolean, motivo?:string, size:number, brand:string|null, moovFirst:boolean|null, durationMs:number|null, width:number|null, height:number|null, videoCodec:string|null, audioCodec:string|null}>} */
export async function probeMp4(file) {
  const info = { verificable: false, motivo: null, size: file.size, brand: null, moovFirst: null, durationMs: null, width: null, height: null, videoCodec: null, audioCodec: null };
  try {
    const order = []; let moov = null, off = 0, n = 0;
    while (off + 8 <= file.size && n++ < MAX_BOXES) { // solo cabeceras: se salta mdat por su tamaño
      const h = await rd(file, off, 16), dv = new DataView(h.buffer);
      let size = dv.getUint32(0), head = 8; const type = ascii(h, 4);
      if (size === 1) { size = Number(dv.getBigUint64(8)); head = 16; } else if (size === 0) size = file.size - off;
      if (size < head || !Number.isSafeInteger(size)) { info.motivo = 'Estructura MP4 inválida.'; return info; }
      order.push(type);
      if (type === 'ftyp') info.brand = ascii(await rd(file, off + head, 4), 0);
      if (type === 'moov') moov = { off, size, head };
      off += size;
    }
    if (!order.includes('ftyp') || !moov) { info.motivo = 'No es un MP4 válido (falta ftyp o moov).'; return info; }
    info.moovFirst = !order.includes('mdat') || order.indexOf('moov') < order.indexOf('mdat');
    if (moov.size > MAX_MOOV) { info.motivo = 'El índice del video es demasiado grande para inspeccionarlo en el navegador.'; return info; }
    const b = await rd(file, moov.off + moov.head, moov.size - moov.head), dv = new DataView(b.buffer);
    const mvhd = find(b, dv, 0, b.length, 'mvhd');
    if (mvhd) {
      const v = b[mvhd.start], base = mvhd.start + 4 + (v === 1 ? 16 : 8);
      const ts = dv.getUint32(base), dur = v === 1 ? Number(dv.getBigUint64(base + 4)) : dv.getUint32(base + 4);
      if (ts > 0) info.durationMs = Math.round((dur / ts) * 1000);
    }
    for (const t of boxes(b, dv, 0, b.length)) {
      if (t.type !== 'trak') continue;
      const tr = parseTrak(b, dv, t);
      if (tr.kind === 'vide' && !info.videoCodec) { info.videoCodec = tr.codec; info.width = tr.width; info.height = tr.height; }
      if (tr.kind === 'soun' && !info.audioCodec) info.audioCodec = tr.codec;
    }
    if (!info.videoCodec || !info.durationMs || !info.width || !info.height) { info.motivo = 'No se pudo leer códec, duración o resolución.'; return info; }
    info.verificable = true;
  } catch (e) { info.motivo = 'No se pudo leer el archivo.'; }
  return info;
}

// Perfiles según documentación oficial de Meta (leída 2026-12-01, Graph API v27.0; revalidar antes de habilitar).
export const PROFILES = {
  fb_reel: { nombre: 'Facebook Reel', minSeg: 3, maxSeg: 90, minAncho: 540, minAlto: 960, aspecto: [9 / 16 - 0.01, 9 / 16 + 0.01], video: ['avc1', 'hvc1', 'hev1', 'vp09', 'av01'], audio: ['mp4a'] },
  ig_reel: { nombre: 'Instagram Reel', minSeg: 3, maxSeg: 900, maxBytes: 300 * 1024 * 1024, maxAncho: 1920, aspecto: [0.01, 10], video: ['avc1', 'hvc1', 'hev1'], audio: ['mp4a'], moovFirst: true },
};
/** @returns {{estado:'ok'|'violacion'|'no_verificable', motivos:string[]}} Violación demostrada → bloqueado; no verificable → requiere acción. */
export function checkProfile(info, perfilId) {
  const p = PROFILES[perfilId]; if (!p) return { estado: 'no_verificable', motivos: ['Perfil desconocido.'] };
  if (info?.simulado) return { estado: 'ok', motivos: [] };
  const v = [];
  if (p.maxBytes && info.size > p.maxBytes) v.push(`Pesa más de ${p.maxBytes / 1024 / 1024} MB.`);
  if (!info.verificable) return v.length ? { estado: 'violacion', motivos: v } : { estado: 'no_verificable', motivos: [info.motivo ?? 'No verificable.'] };
  const seg = info.durationMs / 1000, ar = info.width / info.height;
  if (seg < p.minSeg || seg > p.maxSeg) v.push(`Dura ${seg.toFixed(1)} s (permitido ${p.minSeg}–${p.maxSeg} s).`);
  if (ar < p.aspecto[0] || ar > p.aspecto[1]) v.push(`Relación de aspecto ${info.width}x${info.height} no admitida${perfilId === 'fb_reel' ? ' (se requiere 9:16)' : ''}.`);
  if (p.minAncho && (info.width < p.minAncho || info.height < p.minAlto)) v.push(`Resolución menor que ${p.minAncho}x${p.minAlto}.`);
  if (p.maxAncho && info.width > p.maxAncho) v.push(`Ancho mayor que ${p.maxAncho}.`);
  if (!p.video.includes(info.videoCodec)) v.push(`Códec de video ${info.videoCodec} no admitido.`);
  if (info.audioCodec && !p.audio.includes(info.audioCodec)) v.push(`Códec de audio ${info.audioCodec} no admitido.`);
  if (p.moovFirst && info.moovFirst === false) v.push('El índice (moov) debe ir al inicio del archivo.');
  if (v.length) return { estado: 'violacion', motivos: v };
  if (!info.audioCodec) return { estado: 'ok', motivos: ['Sin pista de audio.'] };
  return { estado: 'ok', motivos: [] };
}
