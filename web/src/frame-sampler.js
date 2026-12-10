// Muestras visuales para el análisis multimodal: fotogramas de un video e imágenes reducidas, SOLO en memoria.
// Nada se escribe ni se guarda; los blob URL se crean y revocan en local-preview.js. Se envían a un proveedor únicamente con autorización del lote.
import { withObjectUrl } from './local-preview.js';

const WIDTH = 512, QUALITY = 0.7;
const MAX_CHARS = 380000; // base64 por imagen; el servidor rechaza más

function encode(source, w, h) {
  const scale = Math.min(1, WIDTH / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * scale)); canvas.height = Math.max(1, Math.round(h * scale));
  canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
  const data = canvas.toDataURL('image/jpeg', QUALITY).split(',')[1] ?? '';
  return data && data.length <= MAX_CHARS ? { mime: 'image/jpeg', data } : null;
}
const once = (el, event, ms = 4000) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('timeout')), ms);
  el.addEventListener(event, () => { clearTimeout(timer); resolve(); }, { once: true });
  el.addEventListener('error', () => { clearTimeout(timer); reject(new Error('media')); }, { once: true });
});

/** Fotogramas representativos (10 %, 50 % y 90 %). Devuelve [] si el navegador no puede decodificar el video. */
export async function sampleVideo(file, points = [0.1, 0.5, 0.9]) {
  const video = document.createElement('video'), out = [];
  try {
    await withObjectUrl(file, async (href) => {
      try {
        video.muted = true; video.preload = 'auto'; video.src = href;
        await once(video, 'loadeddata');
        for (const p of points) {
          const target = Number.isFinite(video.duration) ? video.duration * p : 0;
          if (Math.abs(video.currentTime - target) > 0.01) { const wait = once(video, 'seeked'); video.currentTime = target; await wait; }
          const frame = video.videoWidth ? encode(video, video.videoWidth, video.videoHeight) : null;
          if (frame) out.push(frame);
        }
      } finally { video.removeAttribute('src'); video.load(); }
    });
  } catch { /* video no decodificable: se informa como "sin análisis visual" */ }
  return out;
}
export async function sampleImage(file) {
  try {
    const bitmap = await createImageBitmap(file);
    try { return encode(bitmap, bitmap.width, bitmap.height); } finally { bitmap.close(); }
  } catch { return null; }
}
