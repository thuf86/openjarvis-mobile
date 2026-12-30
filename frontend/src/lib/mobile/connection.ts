import { CapacitorHttp } from '@capacitor/core';
import { tx } from '../i18n';

/** Mirrors `pairing_code` in src/openjarvis/cli/mobile_cmd.py. */
const PAIRING_PREFIX = 'openjarvis-pair:';

export interface Pairing {
  urls: string[];
  key: string;
  name: string;
}

export function decodePairing(code: string): Pairing | null {
  const start = code.indexOf(PAIRING_PREFIX);
  if (start < 0) return null;
  // Copied from a terminal, the code may arrive wrapped over several lines.
  const encoded = code.slice(start + PAIRING_PREFIX.length).replace(/\s+/g, '');
  try {
    const binary = atob(encoded.replace(/-/g, '+').replace(/_/g, '/'));
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    const data = JSON.parse(new TextDecoder().decode(bytes));
    if (data?.v !== 1 || !Array.isArray(data.urls) || typeof data.key !== 'string') return null;
    const urls = data.urls
      .filter((u: unknown): u is string => typeof u === 'string')
      .map(normalizeServerUrl)
      .filter((u: string | null): u is string => u !== null);
    if (urls.length === 0) return null;
    return { urls, key: data.key, name: typeof data.name === 'string' ? data.name : '' };
  } catch {
    return null;
  }
}

/** Accepts what people type ("192.168.0.10") and returns a full base URL. */
export function normalizeServerUrl(input: string): string | null {
  const text = input.trim();
  if (!text) return null;
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text);
  let url: URL;
  try {
    url = new URL(hasScheme ? text : `http://${text}`);
  } catch {
    return null;
  }
  if (!['http:', 'https:'].includes(url.protocol)) return null;
  if (url.username || url.password || url.search || url.hash) return null;
  if (!hasScheme && !url.port) url.port = '8000';
  const path = url.pathname.replace(/\/+$/, '').replace(/\/v1$/, '');
  return `${url.origin}${path}`;
}

/** Home networks, VPN ranges such as Tailscale, and local names. */
export function isPrivateHost(host: string): boolean {
  const name = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (name === 'localhost' || /\.(local|lan|home|internal|ts\.net)$/.test(name)) return true;
  if (/^f[cd][0-9a-f]{2}:|^fe80:|^::1$/.test(name)) return true;
  const parts = name.split('.').map(Number);
  if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) {
    // A bare machine name ("meu-pc") only resolves on the local network.
    return !name.includes('.') && !name.includes(':');
  }
  const [a, b] = parts;
  return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254);
}

export type ConnectionResult = 'ok' | 'unreachable' | 'wrong-key' | 'app-blocked' | 'insecure' | 'not-openjarvis';

export function connectionMessage(result: Exclude<ConnectionResult, 'ok'>): string {
  switch (result) {
    case 'unreachable':
      return tx('No answer from the computer. Check that both are on the same network and that "jarvis mobile" is running.');
    case 'wrong-key':
      return tx('The computer refused the access key. Read the QR code again.');
    case 'app-blocked':
      return tx('The server is on, but it does not accept the app. Start it with "jarvis mobile".');
    case 'insecure':
      return tx('Outside the home network, the address must start with https:// so the key is not exposed.');
    case 'not-openjarvis':
      return tx('Something answered at this address, but it is not OpenJarvis.');
  }
}

/** Check reachability, the key and CORS, telling each failure apart. */
export async function testConnection(url: string, key: string, timeoutMs = 6000): Promise<ConnectionResult> {
  const target = new URL(url);
  if (target.protocol === 'http:' && !isPrivateHost(target.hostname)) return 'insecure';
  try {
    const res = await fetch(`${url}/v1/models`, {
      headers: key ? { Authorization: `Bearer ${key}` } : {},
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.status === 401 || res.status === 403) return 'wrong-key';
    if (!res.ok) return 'not-openjarvis';
    const body = await res.json().catch(() => null);
    return Array.isArray(body?.data) ? 'ok' : 'not-openjarvis';
  } catch {
    // The WebView reports CORS refusals and dead hosts alike; a native request
    // is not subject to CORS, so it can tell them apart.
    try {
      const probe = await CapacitorHttp.get({
        url: `${url}/health`, connectTimeout: timeoutMs, readTimeout: timeoutMs,
      });
      return probe.status === 200 ? 'app-blocked' : 'not-openjarvis';
    } catch {
      return 'unreachable';
    }
  }
}

/** Try every address of the computer at once; the first that works wins. */
export async function findWorkingUrl(
  urls: string[],
  key: string,
  test: typeof testConnection = testConnection,
): Promise<{ url: string; result: ConnectionResult }> {
  const attempts = urls.map(async (url) => ({ url, result: await test(url, key) }));
  const firstOk = new Promise<{ url: string; result: ConnectionResult }>((resolve) => {
    for (const attempt of attempts) void attempt.then((o) => { if (o.result === 'ok') resolve(o); });
  });
  const allFailed = Promise.all(attempts).then((outcomes) =>
    outcomes.find((o) => o.result === 'ok')
      // Any answer says more than "unreachable" from an unrelated address.
      ?? outcomes.find((o) => o.result !== 'unreachable')
      ?? outcomes[0]);
  return Promise.race([firstOk, allFailed]);
}
