// Orden de proveedores por tarea con datos verificables: capacidad del modelo exacto, costo de referencia y los fallos
// (incluidas respuestas con formato inválido, cuotas) y latencia observados en esta sesión. No presume "calidad" que no mide.
import { modelProfile, usdFor } from './model-capabilities.js';
const ORDER = ['gemini', 'gpt', 'claude'];
export const IMAGE_TOKENS = 800; // estimación por imagen reducida a 512 px

export function estimateCallUsd(profile, { chars = 0, images = 0, maxOutputTokens = 2048 } = {}) {
  return usdFor(profile, Math.ceil(chars / 4) + images * IMAGE_TOKENS + 400, maxOutputTokens);
}

/**
 * @param {{provider:string, model:string}[]} candidates
 * @returns ordenados; con `images`, solo modelos con visión comprobada en la tabla.
 */
export function rankProviders(candidates, { stats = new Map(), chars = 0, images = 0 } = {}) {
  const rows = candidates.map(({ provider, model }) => {
    const profile = modelProfile(provider, model);
    const s = stats.get(provider) ?? { ok: 0, fail: 0, ms: 0 };
    const total = s.ok + s.fail;
    return { provider, model, profile, total, failRate: total ? s.fail / total : 0, latency: s.ok ? s.ms / s.ok : 0,
      estimatedUsd: estimateCallUsd(profile, { chars, images }) };
  }).filter((r) => !images || r.profile.vision);
  rows.sort((a, b) => a.failRate - b.failRate || a.estimatedUsd - b.estimatedUsd || a.latency - b.latency || ORDER.indexOf(a.provider) - ORDER.indexOf(b.provider));
  return rows.map(({ provider, model, profile, estimatedUsd, failRate, total }) => ({ provider, model, estimatedUsd, profile,
    reason: `${model}: ${images ? 'admite imágenes, ' : ''}${profile.priceKnown ? `costo estimado US$ ${estimatedUsd.toFixed(4)}` : `precio desconocido, se presupuesta US$ ${estimatedUsd.toFixed(4)}`} por llamada, ${total ? `fallos en la sesión ${Math.round(failRate * 100)} %` : 'sin historial en la sesión'}` }));
}
