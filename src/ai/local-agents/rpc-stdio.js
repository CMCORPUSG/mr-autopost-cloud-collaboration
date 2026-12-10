// Line-delimited JSON-RPC 2.0 over stdio for official local AI agent processes.
// Splits strictly on '\n' (never U+2028/U+2029), terminates process trees cleanly on Windows,
// redacts stderr diagnostics, and refuses unknown incoming interactive tool requests by default.

import { spawn } from 'node:child_process';
import { redactSecrets } from '../../core/redaction.js';

export function redactDiagnosticLine(line) {
  return redactSecrets(String(line ?? '')).slice(0, 600);
}

export function terminateProcessTree(proc) {
  if (!proc || !proc.pid || proc.exitCode !== null || proc.signalCode !== null) return;
  try {
    if (process.platform === 'win32') {
      const killer = spawn('taskkill', ['/PID', String(proc.pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore'
      });
      killer.on('error', () => {
        try { proc.kill('SIGKILL'); } catch {}
      });
    } else {
      proc.kill('SIGTERM');
    }
  } catch {
    try { proc.kill(); } catch {}
  }
}

export class StdioJsonRpcClient {
  constructor({
    name = 'agent',
    command,
    args = [],
    cwd = process.cwd(),
    env = process.env,
    onNotification = () => {},
    onServerRequest = null,
    onDiagnosticLine = () => {},
    onRawDiagnosticLine = () => {},
    onExit = () => {},
    spawnImpl = spawn,
    jsonrpcVersion = null
  }) {
    if (!command) throw Object.assign(new Error(`${name}: executable path required`), { code: 'AGENT_NOT_INSTALLED' });
    this.name = name;
    this.nextId = 0;
    this.pending = new Map();
    this.buffer = '';
    this.stderrBuffer = '';
    this.diagnostics = [];
    this.closed = false;
    this.jsonrpcVersion = jsonrpcVersion;
    this.onNotification = onNotification;
    this.onServerRequest = onServerRequest;
    this.onDiagnosticLine = onDiagnosticLine;
    this.onRawDiagnosticLine = onRawDiagnosticLine;
    this.onExit = onExit;

    const useShell = process.platform === 'win32' && /\.(cmd|bat)$/i.test(command);
    this.proc = spawnImpl(command, args, {
      cwd,
      env,
      windowsHide: true,
      shell: useShell,
      stdio: ['pipe', 'pipe', 'pipe']
    });

    this.proc.stdout.setEncoding('utf8');
    this.proc.stdout.on('data', (chunk) => this.#onStdout(chunk));
    this.proc.stderr.setEncoding('utf8');
    this.proc.stderr.on('data', (chunk) => this.#onStderr(chunk));
    this.proc.stdin.on('error', (err) => this.#finish(err));
    this.proc.on('error', (err) => this.#finish(err));
    this.proc.on('exit', (code, signal) => {
      const detail = signal ? `signal ${signal}` : `code ${code}`;
      this.#finish(Object.assign(new Error(`${this.name} exited (${detail})`), { code: 'AGENT_PROCESS_EXITED', exitCode: code }), false);
    });
  }

  #recordDiagnostic(rawLine) {
    try { this.onRawDiagnosticLine(rawLine); } catch {}
    const clean = redactDiagnosticLine(String(rawLine).replace(/https:\/\/[^\s<>"']+\?[^\s<>"']+/g, '[URL REDACTED]'));
    if (!clean.trim()) return;
    if (this.diagnostics.length >= 200) this.diagnostics.shift();
    this.diagnostics.push(clean);
    try { this.onDiagnosticLine(clean); } catch {}
  }

  #onStderr(chunk) {
    this.stderrBuffer += chunk;
    let idx;
    while ((idx = this.stderrBuffer.indexOf('\n')) >= 0) {
      const line = this.stderrBuffer.slice(0, idx).replace(/\r$/, '');
      this.stderrBuffer = this.stderrBuffer.slice(idx + 1);
      this.#recordDiagnostic(line);
    }
  }

  #onStdout(chunk) {
    this.buffer += chunk;
    let idx;
    while ((idx = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, idx).replace(/\r$/, '');
      this.buffer = this.buffer.slice(idx + 1);
      if (!line.trim()) continue;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        // Non-JSON status/OAuth line printed before or alongside RPC stream (e.g. Antigravity ACP)
        this.#recordDiagnostic(line);
        continue;
      }
      if (!msg || typeof msg !== 'object') continue;
      if (msg.method && msg.id !== undefined) {
        this.#handleServerRequest(msg);
      } else if (msg.method) {
        try { this.onNotification(msg.method, msg.params); } catch {}
      } else if (msg.id !== undefined) {
        const entry = this.pending.get(msg.id);
        if (!entry) continue;
        clearTimeout(entry.timer);
        this.pending.delete(msg.id);
        if (msg.error) {
          const err = Object.assign(new Error(msg.error.message || `${this.name} RPC error`), {
            code: 'AGENT_RPC_ERROR',
            rpcCode: msg.error.code,
            rpcData: msg.error.data
          });
          entry.reject(err);
        } else {
          entry.resolve(msg.result);
        }
      }
    }
  }

  #handleServerRequest(msg) {
    const reply = (payload) => {
      if (this.closed) return;
      const frame = this.jsonrpcVersion ? { jsonrpc: this.jsonrpcVersion, id: msg.id, ...payload } : { id: msg.id, ...payload };
      try { this.proc.stdin.write(JSON.stringify(frame) + '\n'); } catch {}
    };
    if (typeof this.onServerRequest === 'function') {
      Promise.resolve()
        .then(() => this.onServerRequest(msg.method, msg.params))
        .then((result) => reply({ result: result ?? {} }))
        .catch((err) => reply({ error: { code: -32601, message: err?.message || 'Request denied by MR AUTOPOST CLOUD security policy.' } }));
      return;
    }
    reply({ error: { code: -32601, message: 'Interactive tool or permission requests are disabled in editorial mode.' } });
  }

  notify(method, params = undefined) {
    if (this.closed) return;
    const frame = {
      ...(this.jsonrpcVersion ? { jsonrpc: this.jsonrpcVersion } : {}),
      method,
      ...(params !== undefined ? { params } : {})
    };
    this.proc.stdin.write(JSON.stringify(frame) + '\n');
  }

  request(method, params = {}, { timeoutMs = 60_000, signal = null } = {}) {
    if (this.closed) {
      return Promise.reject(Object.assign(new Error(`${this.name} process is closed`), { code: 'AGENT_PROCESS_CLOSED' }));
    }
    if (signal?.aborted) {
      return Promise.reject(Object.assign(new Error(`${this.name} request cancelled`), { code: 'AGENT_CANCELLED' }));
    }
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        if (signal && onAbort) signal.removeEventListener('abort', onAbort);
      };
      const timer = setTimeout(() => {
        this.pending.delete(id);
        cleanup();
        reject(Object.assign(new Error(`${this.name} timed out on ${method}`), { code: 'AGENT_TIMEOUT', method }));
      }, timeoutMs);

      const onAbort = () => {
        this.pending.delete(id);
        cleanup();
        reject(Object.assign(new Error(`${this.name} cancelled on ${method}`), { code: 'AGENT_CANCELLED', method }));
      };
      if (signal) signal.addEventListener('abort', onAbort, { once: true });

      this.pending.set(id, {
        resolve: (value) => { cleanup(); resolve(value); },
        reject: (err) => { cleanup(); reject(err); },
        timer
      });

      const frame = {
        ...(this.jsonrpcVersion ? { jsonrpc: this.jsonrpcVersion } : {}),
        id,
        method,
        params
      };
      try {
        this.proc.stdin.write(JSON.stringify(frame) + '\n');
      } catch (err) {
        this.pending.delete(id);
        cleanup();
        reject(err);
      }
    });
  }

  #finish(error, kill = true) {
    if (this.closed) return;
    this.closed = true;
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(error ?? Object.assign(new Error(`${this.name} closed`), { code: 'AGENT_PROCESS_CLOSED' }));
    }
    this.pending.clear();
    if (kill) terminateProcessTree(this.proc);
    try { this.onExit(error); } catch {}
  }

  close() {
    this.#finish(undefined, true);
  }
}
