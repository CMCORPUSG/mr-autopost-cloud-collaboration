// Extrae la pista de audio de un video EN MEMORIA con Web Audio: WAV mono de 16 kHz, como máximo `maxSeconds`.
// No escribe archivos ni conserva copias; solo se envía a un proveedor con autorización del lote.
const RATE = 16000;
const MAX_INPUT = 320 * 1024 * 1024;

export function wavFromSamples(samples, rate = RATE) {
  const bytes = new Uint8Array(44 + samples.length * 2), view = new DataView(bytes.buffer);
  const text = (o, s) => { for (let i = 0; i < s.length; i++) bytes[o + i] = s.charCodeAt(i); };
  text(0, 'RIFF'); view.setUint32(4, 36 + samples.length * 2, true); text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  text(36, 'data'); view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 32767, true);
  return bytes;
}
const toBase64 = (bytes) => { let out = ''; for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(out); };

/** @returns {Promise<{data:string, seconds:number}|null>} null si no hay audio, es silencio o el navegador no puede decodificarlo. */
export async function extractAudio(file, maxSeconds = 300) {
  if (!file || file.size > MAX_INPUT || typeof OfflineAudioContext === 'undefined') return null;
  try {
    const decoder = new OfflineAudioContext(1, 1, RATE);
    const audio = await decoder.decodeAudioData(await file.arrayBuffer()); // ya remuestreado a 16 kHz
    const length = Math.min(audio.length, maxSeconds * RATE);
    if (length < RATE / 2) return null;
    const mono = new Float32Array(length);
    for (let c = 0; c < audio.numberOfChannels; c++) { const channel = audio.getChannelData(c); for (let i = 0; i < length; i++) mono[i] += channel[i] / audio.numberOfChannels; }
    let peak = 0; for (let i = 0; i < length; i += 16) peak = Math.max(peak, Math.abs(mono[i]));
    if (peak < 0.005) return null; // silencio: no se gasta en transcribirlo
    return { data: toBase64(wavFromSamples(mono)), seconds: Math.round(length / RATE) };
  } catch { return null; }
}
