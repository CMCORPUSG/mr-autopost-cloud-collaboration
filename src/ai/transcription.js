// Transcripción de voz por API oficial. El audio llega como WAV en memoria y no se guarda.
import { TRANSCRIPTION_MODELS, modelProfile, usdFor } from './model-capabilities.js';
const fail = (code) => Object.assign(new Error(code), { code, status: 400 });
export const wavSeconds = (bytes) => Math.max(0, (bytes - 44) / 32000);

/** Candidatos con audio: OpenAI si la cuenta lista un modelo de transcripción; Gemini si el modelo probado admite audio. */
export function transcribers(records) {
  const out = [];
  const gpt = records.get('gpt'), gemini = records.get('gemini');
  const openai = gpt && Object.keys(TRANSCRIPTION_MODELS).find((m) => gpt.models.includes(m));
  if (openai) out.push({ provider: 'gpt', model: openai, usd: (s) => Number(((s / 60) * TRANSCRIPTION_MODELS[openai]).toFixed(6)) });
  if (gemini?.testedModel && modelProfile('gemini', gemini.testedModel).audio) {
    // Gemini cobra el audio por tokens (~32 por segundo); se triplica la tarifa de texto como margen.
    out.push({ provider: 'gemini', model: gemini.testedModel, usd: (s) => usdFor(modelProfile('gemini', gemini.testedModel), Math.ceil(s * 32) * 3, 2048) });
  }
  return out.sort((a, b) => a.usd(60) - b.usd(60));
}

const status = (r) => fail(r.status === 401 || r.status === 403 ? 'PROVIDER_AUTH_FAILED' : r.status === 429 ? 'QUOTA_EXHAUSTED' : 'PROVIDER_REQUEST_FAILED');

export async function transcribe({ provider, model, key, audio, fetchImpl }) {
  let response;
  const signal = AbortSignal.timeout(120000);
  if (provider === 'gpt') {
    const form = new FormData();
    form.append('file', new Blob([Buffer.from(audio, 'base64')], { type: 'audio/wav' }), 'audio.wav');
    form.append('model', model); form.append('response_format', 'json');
    response = await fetchImpl('https://api.openai.com/v1/audio/transcriptions', { method: 'POST', headers: { Authorization: 'Bearer ' + key }, body: form, redirect: 'error', signal });
    if (!response.ok) throw status(response);
    return String((await response.json()).text ?? '').trim();
  }
  response = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST', redirect: 'error', signal, headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'Transcribe literalmente la voz de este audio en su idioma. Responde solo con la transcripción; si no hay voz, responde vacío.' }, { inline_data: { mime_type: 'audio/wav', data: audio } }] }], generationConfig: { temperature: 0, maxOutputTokens: 2048 } }),
  });
  if (!response.ok) throw status(response);
  return String((await response.json())?.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '').trim();
}
