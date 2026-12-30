import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  decodePairing, findWorkingUrl, isPrivateHost, normalizeServerUrl, testConnection,
  type ConnectionResult,
} from './connection';

// Same encoding as `pairing_code` in mobile_cmd.py: UTF-8, base64url, no padding.
const encode = (payload: unknown) =>
  `openjarvis-pair:${btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(payload))))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;

afterEach(() => vi.unstubAllGlobals());

describe('pairing code', () => {
  const payload = { v: 1, urls: ['http://10.0.0.2:8000'], key: 'k', name: 'Área de João' };

  it('reads what the computer prints, even wrapped by the terminal', () => {
    const code = encode(payload);
    const expected = { urls: ['http://10.0.0.2:8000'], key: 'k', name: 'Área de João' };
    expect(decodePairing(code)).toEqual(expected);
    expect(decodePairing(`  ${code.slice(0, 40)}\n${code.slice(40)}\n`)).toEqual(expected);
  });

  it('refuses anything else', () => {
    for (const bad of ['', 'https://example.com', 'openjarvis-pair:###', encode({ ...payload, v: 2 }),
      encode({ ...payload, urls: [] }), encode({ ...payload, urls: ['javascript:alert(1)'] }), encode(null)]) {
      expect(decodePairing(bad)).toBeNull();
    }
  });
});

describe('server address', () => {
  it.each([
    ['192.168.0.10', 'http://192.168.0.10:8000'],
    ['192.168.0.10:9000/', 'http://192.168.0.10:9000'],
    ['http://pc.local:8000/v1', 'http://pc.local:8000'],
    ['https://casa.example.com', 'https://casa.example.com'],
    ['  meu-pc ', 'http://meu-pc:8000'],
  ])('%s becomes %s', (typed, url) => expect(normalizeServerUrl(typed)).toBe(url));

  it.each(['', 'ftp://x', 'http://user:pw@host', 'http://'])('rejects %j', (typed) =>
    expect(normalizeServerUrl(typed)).toBeNull());

  it('knows which hosts are local', () => {
    for (const host of ['192.168.1.2', '10.0.0.1', '172.16.0.1', '100.64.1.1', 'pc.local', 'meu-pc', 'pc.tail1.ts.net']) {
      expect(isPrivateHost(host), host).toBe(true);
    }
    for (const host of ['8.8.8.8', '172.32.0.1', '100.128.0.1', 'example.com', '192.168.evil.com']) {
      expect(isPrivateHost(host), host).toBe(false);
    }
  });
});

describe('connection test', () => {
  const answer = (status: number, body: unknown = {}) =>
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status })));

  it('never sends the key in clear text over the internet', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    expect(await testConnection('http://example.com', 'k')).toBe('insecure');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('tells the outcomes apart', async () => {
    answer(200, { data: [] });
    expect(await testConnection('http://10.0.0.2:8000', 'k')).toBe('ok');
    answer(401);
    expect(await testConnection('http://10.0.0.2:8000', 'k')).toBe('wrong-key');
    answer(200, { hello: 'router' });
    expect(await testConnection('http://10.0.0.2:8000', 'k')).toBe('not-openjarvis');
  });

  it('uses the first working address without waiting for dead ones', async () => {
    const test = (url: string): Promise<ConnectionResult> =>
      url === 'b' ? Promise.resolve('ok') : new Promise(() => {});
    expect(await findWorkingUrl(['a', 'b'], 'k', test)).toEqual({ url: 'b', result: 'ok' });
  });

  it('reports the most useful failure', async () => {
    const test = async (url: string): Promise<ConnectionResult> => (url === 'b' ? 'wrong-key' : 'unreachable');
    expect(await findWorkingUrl(['a', 'b'], 'k', test)).toEqual({ url: 'b', result: 'wrong-key' });
  });
});
