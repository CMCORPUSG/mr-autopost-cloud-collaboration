// Centralized i18n module for MR AUTOPOST CLOUD — supports es (default), en, vi.
// Uses static ESM JSON imports (zero runtime fetch calls, full UTF-8 & CSP compliance).
// Language is strictly decoupled from schedule timezone (e.g. America/Lima remains intact).

import es from './locales/es.json' with { type: 'json' };
import en from './locales/en.json' with { type: 'json' };
import vi from './locales/vi.json' with { type: 'json' };

export const DEFAULT_LANGUAGE = 'es';
export const SUPPORTED_LANGUAGES = Object.freeze([
  { code: 'es', label: 'Español', short: 'ES', bcp47: 'es-PE' },
  { code: 'en', label: 'English', short: 'EN', bcp47: 'en-US' },
  { code: 'vi', label: 'Tiếng Việt', short: 'VI', bcp47: 'vi-VN' }
]);

const LOCALES = Object.freeze({ es, en, vi });
const BCP47_MAP = Object.freeze({ es: 'es-PE', en: 'en-US', vi: 'vi-VN' });

let activeLanguage = DEFAULT_LANGUAGE;
const listeners = new Set();

export function normalizeLanguage(code) {
  const s = String(code ?? '').trim().toLowerCase().split(/[-_]/)[0];
  return Object.hasOwn(LOCALES, s) ? s : DEFAULT_LANGUAGE;
}

export function getLanguage() {
  return activeLanguage;
}

export function getBcp47Locale(lang = activeLanguage) {
  return BCP47_MAP[normalizeLanguage(lang)] || 'es-PE';
}

export function setLanguage(lang) {
  const next = normalizeLanguage(lang);
  if (next === activeLanguage) return activeLanguage;
  activeLanguage = next;
  for (const fn of listeners) {
    try { fn(activeLanguage); } catch {}
  }
  return activeLanguage;
}

export function onLanguageChange(fn) {
  if (typeof fn !== 'function') return () => {};
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function resolvePath(dict, key) {
  if (!dict || typeof key !== 'string') return undefined;
  const parts = key.split('.');
  let cur = dict;
  for (const part of parts) {
    if (!cur || typeof cur !== 'object' || !Object.hasOwn(cur, part)) return undefined;
    cur = cur[part];
  }
  return typeof cur === 'string' ? cur : undefined;
}

function interpolate(template, params = {}) {
  return String(template).replace(/\{([a-zA-Z0-9_]+)\}/g, (_, k) =>
    Object.hasOwn(params, k) && params[k] !== undefined && params[k] !== null ? String(params[k]) : `{${k}}`
  );
}

/**
 * Translate semantic key with optional pluralization (`count`) and `{var}` interpolation.
 * Falls back safely: active language -> Spanish (`es`) -> key string.
 */
export function t(key, params = undefined, lang = activeLanguage) {
  const safeLang = normalizeLanguage(lang);
  const dict = LOCALES[safeLang] || es;
  let lookupKey = key;
  if (params && typeof params.count === 'number') {
    const pluralKey = params.count === 1 ? `${key}_one` : `${key}_other`;
    if (resolvePath(dict, pluralKey) !== undefined || resolvePath(es, pluralKey) !== undefined) {
      lookupKey = pluralKey;
    }
  }
  const template = resolvePath(dict, lookupKey) ?? resolvePath(es, lookupKey);
  if (template === undefined) return String(key);
  return params ? interpolate(template, params) : template;
}

export function formatNumber(value, opts = {}, lang = activeLanguage) {
  if (!Number.isFinite(value)) return t('common.nd', undefined, lang);
  return new Intl.NumberFormat(getBcp47Locale(lang), opts).format(value);
}

/**
 * Format date/time using the active UI language's regional formatting while keeping
 * `timeZone` strictly independent (defaults to America/Lima).
 */
export function formatDate(value, { timeZone = 'America/Lima', lang = activeLanguage, ...opts } = {}) {
  if (value === null || value === undefined || value === '') return t('common.nd', undefined, lang);
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return t('common.nd', undefined, lang);
  return new Intl.DateTimeFormat(getBcp47Locale(lang), {
    timeZone,
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    ...opts
  }).format(d);
}

function flattenKeys(obj, prefix = '', out = new Map()) {
  for (const k of Object.keys(obj)) {
    const full = prefix ? `${prefix}.${k}` : k;
    if (obj[k] && typeof obj[k] === 'object' && !Array.isArray(obj[k])) {
      flattenKeys(obj[k], full, out);
    } else {
      out.set(full, String(obj[k] ?? ''));
    }
  }
  return out;
}

function extractPlaceholders(str) {
  return [...String(str).matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((m) => m[1]).sort();
}

/**
 * Validate 100% key and placeholder parity across es, en, and vi locales.
 */
export function validateLocales() {
  const master = flattenKeys(es);
  const missing = {};
  const extra = {};
  const placeholderMismatch = {};

  for (const { code } of SUPPORTED_LANGUAGES) {
    if (code === 'es') continue;
    const target = flattenKeys(LOCALES[code]);
    const miss = [];
    const ext = [];
    const mismatch = [];
    for (const [k, val] of master) {
      if (!target.has(k)) {
        miss.push(k);
      } else {
        const a = extractPlaceholders(val);
        const b = extractPlaceholders(target.get(k));
        if (JSON.stringify(a) !== JSON.stringify(b)) mismatch.push(k);
      }
    }
    for (const k of target.keys()) {
      if (!master.has(k)) ext.push(k);
    }
    if (miss.length) missing[code] = miss;
    if (ext.length) extra[code] = ext;
    if (mismatch.length) placeholderMismatch[code] = mismatch;
  }

  return {
    ok: Object.keys(missing).length === 0 && Object.keys(extra).length === 0 && Object.keys(placeholderMismatch).length === 0,
    totalKeys: master.size,
    missing,
    extra,
    placeholderMismatch
  };
}
