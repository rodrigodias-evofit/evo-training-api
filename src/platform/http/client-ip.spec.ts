import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TEST_WEB_SHARED_SECRET as SECRET } from '../../../test/support/env.js';
import { clientIp } from './client-ip.js';
const req = (headers: Record<string, string>, ip = '198.51.100.9') => ({ ip, headers });

describe('clientIp (L-81)', () => {
  const old = process.env.WEB_SHARED_SECRET;
  beforeEach(() => { process.env.WEB_SHARED_SECRET = SECRET; });
  afterEach(() => { if (old === undefined) delete process.env.WEB_SHARED_SECRET; else process.env.WEB_SHARED_SECRET = old; });

  it('cabeçalho de IP sem a chave é ignorado', () => {
    expect(clientIp(req({ 'x-evo-client-ip': '203.0.113.5' }))).toBe('198.51.100.9');
  });
  it('com chave errada é ignorado', () => {
    expect(clientIp(req({ 'x-evo-client-ip': '203.0.113.5', 'x-evo-web-key': 'x'.repeat(SECRET.length) }))).toBe('198.51.100.9');
    expect(clientIp(req({ 'x-evo-client-ip': '203.0.113.5', 'x-evo-web-key': '' }))).toBe('198.51.100.9');
  });
  it('com a chave certa usa o IP informado (v4 e v6)', () => {
    expect(clientIp(req({ 'x-evo-client-ip': '203.0.113.5', 'x-evo-web-key': SECRET }))).toBe('203.0.113.5');
    expect(clientIp(req({ 'x-evo-client-ip': '2001:db8::1', 'x-evo-web-key': SECRET }))).toBe('2001:db8::1');
  });
  it('valor que não é IP é ignorado, mesmo com a chave certa', () => {
    for (const bad of ['nao-e-ip', '999.1.1.1', '1.2.3.4, 5.6.7.8', '', '1.2.3.4:80']) {
      expect(clientIp(req({ 'x-evo-client-ip': bad, 'x-evo-web-key': SECRET })), bad).toBe('198.51.100.9');
    }
  });
  it('sem WEB_SHARED_SECRET configurado, ou com segredo curto, nunca confia no cabeçalho', () => {
    delete process.env.WEB_SHARED_SECRET;
    expect(clientIp(req({ 'x-evo-client-ip': '203.0.113.5', 'x-evo-web-key': SECRET }))).toBe('198.51.100.9');
    process.env.WEB_SHARED_SECRET = 'curto';
    expect(clientIp(req({ 'x-evo-client-ip': '203.0.113.5', 'x-evo-web-key': 'curto' }))).toBe('198.51.100.9');
  });
});
