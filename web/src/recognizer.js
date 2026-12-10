// Reconocimiento de archivos de un expediente. Solo usa nombre/tamaño: nunca lee ni guarda bytes (Zero Storage).
export const MAX_FILES = 500;
export const SRT_MAX_BYTES = 200 * 1024; // límite de Facebook para captions (200K)
const VIDEO = /\.mp4$/i;
const IMAGE = /\.(jpe?g|png)$/i;
const SRT = /^(.*?)[._-](es|en|vi)\.srt$/i;
const ANY_SRT = /\.srt$/i;
const NUMBERED = /^(\d{3})\.(jpe?g|png)$/i;
const SCRIPT = /(guion|guión|script).*\.(txt|md|docx)$/i;
const SOURCES = /(fuentes|creditos|créditos|sources).*\.(txt|md|docx)$/i;
const HIDDEN = /^(\.|thumbs\.db$|desktop\.ini$)/i; // .DS_Store, ._x, Thumbs.db…

const base = (name) => name.replace(/\.[^.]+$/, '');
const leaf = (f) => String(f.name ?? '').normalize('NFC').split(/[\\/]/).pop();

/** @param {{name:string,size?:number}[]} input */
export function recognize(input) {
  const out = { videos: [], carouselVideo: null, images: [], script: null, sources: null, unknown: [], ignored: 0, issues: [] };
  const add = (nivel, codigo, mensaje) => out.issues.push({ nivel, codigo, mensaje });
  let files = input;
  if (files.length > MAX_FILES) { add('error', 'DEMASIADOS_ARCHIVOS', `La carpeta tiene ${files.length} archivos (máximo ${MAX_FILES}). Elige un lote de contenido más pequeño.`); files = files.slice(0, MAX_FILES); }

  const covers = new Map(), srts = new Map(), videoFiles = [], seen = new Map();
  for (const raw of files) {
    const n = leaf(raw), f = { name: n, size: raw.size ?? 0 };
    if (HIDDEN.test(n)) { out.ignored++; continue; }
    const key = n.toLowerCase();
    seen.set(key, (seen.get(key) ?? 0) + 1);
    if (seen.get(key) > 1) continue; // el duplicado se informa abajo y no se procesa
    if (NUMBERED.test(n)) { out.images.push({ ...f, order: Number(n.slice(0, 3)) }); continue; }
    const s = SRT.exec(n);
    if (s) { const k = s[1].toLowerCase(); (srts.get(k) ?? srts.set(k, {}).get(k))[s[2].toLowerCase()] = f; if (f.size > SRT_MAX_BYTES) add('error', 'SRT_GRANDE', `${n}: supera ${SRT_MAX_BYTES / 1024} KB (límite de captions de Facebook).`); continue; }
    if (VIDEO.test(n)) { videoFiles.push(f); continue; }
    if (ANY_SRT.test(n)) { out.unknown.push(n); add('aviso', 'SRT_NOMBRE', `${n}: el SRT debe llamarse <video>.es.srt, <video>.en.srt o <video>.vi.srt.`); continue; }
    if (IMAGE.test(n)) { covers.set(base(n).toLowerCase(), f); continue; }
    if (SOURCES.test(n)) { out.sources = f; continue; }
    if (SCRIPT.test(n)) { out.script = f; continue; }
    out.unknown.push(n);
  }
  for (const [k, c] of seen) if (c > 1) add('error', 'DUPLICADO', `Hay ${c} archivos con el nombre "${k}" (en carpetas distintas o con otra mayúscula). Deja uno solo.`);

  for (const v of videoFiles) {
    const key = base(v.name).toLowerCase();
    if (/(carrusel|carousel)/i.test(key)) { out.carouselVideo = { ...v, cover: covers.get(key) ?? null, srt: srts.get(key) ?? {} }; covers.delete(key); continue; }
    out.videos.push({ ...v, key, cover: covers.get(key) ?? null, srt: srts.get(key) ?? {} });
  }
  out.videos.sort((a, b) => a.name.localeCompare(b.name, 'es', { numeric: true }));
  out.images.sort((a, b) => a.order - b.order);
  for (const [k, c] of covers) if (!out.videos.some((v) => v.key === k)) out.unknown.push(c.name);

  if (!out.videos.length && !out.carouselVideo && !out.images.length) add('error', 'SIN_CONTENIDO', 'No hay videos MP4 ni imágenes numeradas para publicar.');
  else {
    for (const v of out.videos) {
      if (!v.cover) add('error', 'SIN_PORTADA', `${v.name}: falta portada con el mismo nombre.`);
      for (const l of ['es', 'en']) if (!v.srt[l]) add('error', 'SIN_SRT_' + l.toUpperCase(), `${v.name}: falta SRT ${l.toUpperCase()} (${v.key}.${l}.srt).`);
    }
    if (out.images.length) {
      const nums = out.images.map((i) => i.order);
      const missing = Array.from({ length: Math.max(...nums) }, (_, i) => i + 1).filter((n) => !nums.includes(n));
      if (missing.length) add('error', 'IMAGENES_FALTAN', `Faltan imágenes: ${missing.map((n) => String(n).padStart(3, '0')).join(', ')}.`);
      if (nums.some((n) => n < 1 || n > MAX_FILES)) add('error', 'IMAGENES_RANGO', 'Posición de imagen fuera del rango del lote.');
      if (nums.length !== 10) add('aviso','CAROUSEL_V1_LIMIT','Carrusel preparado con '+nums.length+' imágenes; el contrato actual de simulación admite 10. Otros tamaños requieren revisión por destino.');
      if (out.images.some((i) => /\.png$/i.test(i.name))) add('aviso', 'IG_SOLO_JPEG', 'Hay imágenes PNG: la API de Instagram solo admite JPEG (≤8 MB). Facebook las acepta; el carrusel de Instagram ya es manual.');
    } else add('aviso', 'SIN_IMAGENES', 'No se detectaron imágenes de carrusel.');
    if (!out.carouselVideo) add('aviso', 'SIN_CARRUSEL', 'No se detectó el MP4 del carrusel (nombre con "carrusel").');
    else if (!out.carouselVideo.cover) add('error', 'CAR_SIN_PORTADA', 'Video del carrusel: falta portada.');
    // El guion es opcional; no es requisito para preparar un lote.
    if (!out.sources) add('aviso', 'SIN_FUENTES', 'No se detectaron fuentes/créditos (recomendado).');
    if (out.videos.length || out.carouselVideo) add('aviso', 'VERIF_PENDIENTE', 'Formato, duración y resolución de los MP4 no se verifican en el navegador: estado "requiere verificación" hasta probarlos con la plataforma.');
  }
  out.ok = !out.issues.some((i) => i.nivel === 'error');
  return out;
}
