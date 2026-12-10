const hosts = {
  gpt: ['openai.com','chatgpt.com'],
  claude: ['claude.ai','anthropic.com'],
  gemini: ['accounts.google.com','antigravity.google','antigravity.google.com'],
  muse: ['meta.ai','muse.ai','facebook.com','meta.com','oculus.com']
};
export function agentAuthUrl(provider, value) {
  if (typeof value !== 'string' || value.length > 16000 || !hosts[provider]) return null;
  try {
    const url = new URL(value);
    const h = url.hostname.toLowerCase();
    if (url.protocol !== 'https:' || url.username || url.password || url.port || !hosts[provider].some(domain => h === domain || h.endsWith('.'+domain))) return null;
    return url.href;
  } catch { return null; }
}
export function extractAgentAuthUrl(provider, text) {
  for (const m of String(text??'').matchAll(/https:\/\/[^\s<>"']+/g)) {
    const value = agentAuthUrl(provider, m[0].replace(/[),.;]+$/, ''));
    if (value) return value;
  }
  return null;
}
