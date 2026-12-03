const SENSITIVE_KEY_RE = /(api[_-]?key|secret|token|password|authorization|cookie)/i;

function isLoggingDisabled(): boolean {
  if (process.env.LOG_LEVEL === 'silent') return true;
  if (process.env.VITEST && !process.env.LOG_LEVEL) return true;
  return false;
}

function formatTime(): string {
  return new Date().toISOString().slice(11, 23);
}

export function truncateLog(value: unknown, maxLen = 140): string {
  const str = typeof value === 'string' ? value : JSON.stringify(value);
  if (!str) return '';
  const singleLine = str.replace(/\s+/g, ' ').trim();
  return singleLine.length > maxLen ? `${singleLine.slice(0, maxLen)}…` : singleLine;
}

export function redactObject(input: unknown): unknown {
  if (Array.isArray(input)) {
    return input.map(redactObject);
  }
  if (input && typeof input === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (SENSITIVE_KEY_RE.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactObject(v);
      }
    }
    return out;
  }
  return input;
}

export const logger = {
  info(scope: string, message: string, meta?: Record<string, unknown>): void {
    if (isLoggingDisabled()) return;
    const suffix = meta ? ` ${truncateLog(redactObject(meta), 220)}` : '';
    console.log(`[${formatTime()}] [${scope}] ${message}${suffix}`);
  },

  warn(scope: string, message: string, meta?: Record<string, unknown>): void {
    if (isLoggingDisabled()) return;
    const suffix = meta ? ` ${truncateLog(redactObject(meta), 220)}` : '';
    console.warn(`[${formatTime()}] [${scope}] WARN: ${message}${suffix}`);
  },

  error(scope: string, message: string, err?: unknown): void {
    if (isLoggingDisabled()) return;
    const detail = err instanceof Error ? err.message : err ? String(err) : '';
    console.error(`[${formatTime()}] [${scope}] ERROR: ${message}${detail ? ` — ${detail}` : ''}`);
  },
};
