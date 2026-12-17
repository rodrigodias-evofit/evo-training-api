/** IPv4 -> 3 octetos (a.b.c.0); IPv6 -> /48 (3 primeiros grupos). Nunca registre o IP inteiro. */
export function truncateIp(ip: string | undefined): string | undefined {
  if (!ip) return undefined;
  const v4 = ip.replace(/^::ffff:/i, '');
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(v4)) return `${v4.split('.').slice(0, 3).join('.')}.0`;
  if (ip.includes(':')) {
    const parts = expandV6(ip);
    return parts ? `${parts.slice(0, 3).join(':')}::` : undefined;
  }
  return undefined;
}

function expandV6(ip: string): string[] | null {
  const [head = '', tail] = ip.split('::');
  const h = head ? head.split(':') : [];
  const t = tail !== undefined && tail !== '' ? tail.split(':') : [];
  if (tail === undefined) return h.length === 8 ? h : null;
  const fill = 8 - h.length - t.length;
  if (fill < 0) return null;
  return [...h, ...Array<string>(fill).fill('0'), ...t];
}
