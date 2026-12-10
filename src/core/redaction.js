// Centralized secret and personal-path redaction — MR AUTOPOST CLOUD
// Prevents tokens, API keys, OAuth secrets, DPAPI blobs, and owner local paths from leaking to logs, RPC, or HTTP errors.

const STRING_REDACTIONS = Object.freeze([
  [/(\bBearer\s+)[A-Za-z0-9._~+/=-]{10,}/gi, '$1[REDACTED]'],
  [/\b(?:sk|rk|pk)-(?:proj-|live-|test-)?[A-Za-z0-9_-]{12,}\b/g, '[REDACTED_API_KEY]'],
  [/\bAIza[0-9A-Za-z_-]{20,}\b/g, '[REDACTED_GOOGLE_KEY]'],
  [/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g, '[REDACTED_GITHUB_TOKEN]'],
  [/\bEAA[A-Za-z0-9]{16,}\b/g, '[REDACTED_META_TOKEN]'],
  [/\bya29\.[A-Za-z0-9._-]{16,}\b/g, '[REDACTED_OAUTH_TOKEN]'],
  [/\b(?:1\/\/[A-Za-z0-9._-]{16,})\b/g, '[REDACTED_REFRESH_TOKEN]'],
  [/((?:refresh_token|access_token|id_token|client_secret|api_key|apiKey|authorization|cookie|set-cookie|dpapi|password|ownerSecret|hmacKey)["'=:\s]+)([^\s"',}\]]+)/gi, '$1[REDACTED]'],
  [/[A-Za-z]:\\Users\\[^\\/"':\r\n]+/gi, '[REDACTED_USER_PATH]'],
  [/\/Users\/[^/\r\n]+/gi, '[REDACTED_USER_PATH]'],
  [/[A-Za-z]:\\MR\s+AUTOPOST\s+CLOUD/gi, '[REDACTED_OWNER_ROOT]']
]);

const SENSITIVE_KEY_RE = /^(?:token|access_token|refresh_token|id_token|client_secret|clientSecret|apiKey|api_key|secret|ownerSecret|password|cookie|cookies|authorization|dpapi|privateKey|sessionSigningKeyHex|hmacKey)$/i;

export function redactSecrets(input, depth = 0) {
  if (input === null || input === undefined) return input;
  if (typeof input === 'string') {
    let out = input;
    for (const [rx, repl] of STRING_REDACTIONS) {
      out = out.replace(rx, repl);
    }
    return out;
  }
  if (typeof input === 'number' || typeof input === 'boolean') return input;
  if (depth >= 6) return '[REDACTED_DEPTH]';
  if (input instanceof Error) {
    return redactErrorObject(input);
  }
  if (Array.isArray(input)) {
    return input.map((item) => redactSecrets(item, depth + 1));
  }
  if (typeof input === 'object') {
    const clean = {};
    for (const [k, v] of Object.entries(input)) {
      if (SENSITIVE_KEY_RE.test(k)) {
        clean[k] = v ? '[REDACTED]' : null;
      } else {
        clean[k] = redactSecrets(v, depth + 1);
      }
    }
    return clean;
  }
  return String(input);
}

export function redactErrorObject(err) {
  if (!err || typeof err !== 'object') {
    return { code: 'UNKNOWN_ERROR', message: redactSecrets(String(err || 'Unknown error')), status: 500 };
  }
  return {
    code: typeof err.code === 'string' ? err.code : 'INTERNAL_ERROR',
    message: redactSecrets(String(err.message || err.code || 'Internal error')).slice(0, 400),
    status: Number.isInteger(err.status) ? err.status : 500
  };
}
