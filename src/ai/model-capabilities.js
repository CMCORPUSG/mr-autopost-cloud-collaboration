// Capacidades y precios de REFERENCIA por modelo exacto (US$ por millón de tokens). Cargados a mano; no se consultan en
// línea y pueden quedar desactualizados: verificar en la página oficial de precios de cada proveedor antes de confiar en una cifra.
// Un modelo que no está aquí NO se considera gratis ni multimodal.
export const PRICING_AS_OF = '2026-12';
const M = (pattern, vision, audio, input, output) => ({ pattern, vision, audio, input, output });
const TABLE = {
  gpt: [M(/^gpt-4o-mini(-\d{4}-\d\d-\d\d)?$/, true, false, 0.15, 0.6), M(/^gpt-4o(-\d{4}-\d\d-\d\d)?$/, true, false, 2.5, 10),
    M(/^gpt-4\.1-mini(-\d{4}-\d\d-\d\d)?$/, true, false, 0.4, 1.6), M(/^gpt-4\.1(-\d{4}-\d\d-\d\d)?$/, true, false, 2, 8)],
  gemini: [M(/^gemini-2\.5-flash(-\d{3})?$/, true, true, 0.3, 2.5), M(/^gemini-2\.5-pro(-\d{3})?$/, true, true, 1.25, 10), M(/^gemini-2\.0-flash(-\d{3})?$/, true, true, 0.1, 0.4)],
  claude: [M(/^claude-3-5-haiku/, true, false, 0.8, 4), M(/^claude-3-(5|7)-sonnet/, true, false, 3, 15), M(/^claude-sonnet-4/, true, false, 3, 15),
    M(/^claude-haiku-4/, true, false, 1, 5), M(/^claude-opus-4/, true, false, 15, 75)],
};
// Si el precio es desconocido se presupuesta con la tarifa más alta de la tabla.
export const UNKNOWN_PRICE = Object.freeze({ input: 15, output: 75 });
export const TRANSCRIPTION_MODELS = Object.freeze({ 'gpt-4o-mini-transcribe': 0.003, 'whisper-1': 0.006, 'gpt-4o-transcribe': 0.006 }); // US$ por minuto

export function modelProfile(provider, model) {
  const hit = (TABLE[provider] ?? []).find((m) => m.pattern.test(model ?? ''));
  return hit ? { vision: hit.vision, audio: hit.audio, input: hit.input, output: hit.output, priceKnown: true }
    : { vision: false, audio: false, ...UNKNOWN_PRICE, priceKnown: false };
}
export const usdFor = (profile, inputTokens, outputTokens) => Number(((inputTokens * profile.input + outputTokens * profile.output) / 1e6).toFixed(6));
