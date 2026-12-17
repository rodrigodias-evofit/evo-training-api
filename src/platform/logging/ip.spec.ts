import { describe, expect, it } from 'vitest';
import { truncateIp } from './ip.js';

describe('truncateIp', () => {
  it('IPv4 vira 3 octetos', () => expect(truncateIp('203.0.113.77')).toBe('203.0.113.0'));
  it('IPv4 mapeado em IPv6', () => expect(truncateIp('::ffff:203.0.113.77')).toBe('203.0.113.0'));
  it('IPv6 vira /48', () => expect(truncateIp('2001:db8:abcd:12:1:2:3:4')).toBe('2001:db8:abcd::'));
  it('IPv6 comprimido', () => expect(truncateIp('2001:db8::1')).toBe('2001:db8:0::'));
  it('vazio', () => expect(truncateIp(undefined)).toBeUndefined());
});
