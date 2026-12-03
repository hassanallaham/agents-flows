import crypto from 'node:crypto';
import path from 'node:path';
import net from 'node:net';

export function resolveWithinWorkspace(workspaceRoot: string, targetPath: string): string {
  const base = path.resolve(workspaceRoot);
  const resolved = path.resolve(base, targetPath);
  if (resolved !== base && !resolved.startsWith(base + path.sep)) {
    throw new Error(`Access denied: path "${targetPath}" escapes workspace root "${base}"`);
  }
  return resolved;
}

function isPrivateIp(host: string): boolean {
  const lower = host.toLowerCase();
  if (
    lower === 'localhost' ||
    lower === '::1' ||
    lower === '0.0.0.0' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }

  if (net.isIPv4(lower)) {
    const parts = lower.split('.').map(Number);
    if (parts[0] === 127) return true;
    if (parts[0] === 10) return true;
    if (parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
  }

  if (net.isIPv6(lower)) {
    if (lower === '::1' || lower.startsWith('fe80:') || lower.startsWith('fc') || lower.startsWith('fd')) {
      return true;
    }
  }

  return false;
}

export function assertSafePublicUrl(urlString: string, allowPrivate = false): URL {
  let parsed: URL;
  try {
    parsed = new URL(urlString);
  } catch {
    throw new Error(`Invalid URL: "${urlString}"`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported URL protocol "${parsed.protocol}". Only http and https are allowed.`);
  }
  const hostname = parsed.hostname.replace(/^\[|\]$/g, '');
  if (!allowPrivate && isPrivateIp(hostname)) {
    throw new Error(`Blocked request to private or loopback host "${hostname}"`);
  }
  return parsed;
}

export function hashMemoryText(text: string): string {
  const normalized = text.trim().replace(/\s+/g, ' ');
  return crypto.createHash('sha256').update(normalized).digest('hex');
}
