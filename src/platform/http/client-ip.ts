import { timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { sha256 } from '../crypto/hash.js';

interface IpRequest {
  ip?: string;
  headers: Record<string, string | string[] | undefined>;
}

const one = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v);

/**
 * Endereço do cliente para toda regra por IP (nunca use `req.ip` direto: L-81).
 * A web fala com a API pelo servidor dela. Ela manda `X-Evo-Client-Ip` e `X-Evo-Web-Key`.
 * O endereço só vale se a chave confere com WEB_SHARED_SECRET (tempo constante) e o valor é um IP válido.
 */
export function clientIp(req: IpRequest): string | undefined {
  const secret = process.env.WEB_SHARED_SECRET;
  const key = one(req.headers['x-evo-web-key']);
  const claimed = one(req.headers['x-evo-client-ip'])?.trim();
  if (secret && secret.length >= 32 && key && claimed && isIP(claimed) !== 0) {
    // compara os hashes: mesmo tamanho sempre, sem `===` em segredo
    if (timingSafeEqual(sha256(key), sha256(secret))) return claimed;
  }
  return req.ip;
}

/**
 * Chave do limite por minuto. IPv4 vai inteiro. IPv6 vai pela rede /64, porque um só aparelho tem a rede inteira
 * e trocaria de endereço a cada pedido. O `URL` escreve o IPv6 sempre do mesmo jeito.
 */
export function rateLimitIp(req: IpRequest): string {
  const ip = clientIp(req)?.replace(/^::ffff:(?=\d+\.)/i, '').replace(/%.*$/, '');
  if (!ip) return 'sem-ip';
  if (isIP(ip) !== 6) return ip;
  const [head = '', tail = ''] = new URL(`http://[${ip}]`).hostname.slice(1, -1).split('::');
  const groups = (part: string) => (part ? part.split(':') : []);
  const [h, t] = [groups(head), groups(tail)];
  return [...h, ...Array<string>(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t].slice(0, 4).join(':');
}

/** IP inteiro e válido, sem o prefixo `::ffff:` do IPv4 nem a zona do IPv6; `null` quando não há IP válido. */
export function normalizeIp(raw: string | undefined): string | null {
  const ip = raw?.trim().replace(/^::ffff:(?=\d+\.)/i, '').replace(/%.*$/, '');
  return ip && isIP(ip) !== 0 ? ip : null;
}

/**
 * IP do cliente para o registro de acesso (Marco Civil, art. 15; tabela `access_ip_log`). O registro de log nunca leva este valor
 * (o log não tem campo de IP; o bloqueio de login usa só o HMAC do IP truncado).
 */
export function accessIp(req: IpRequest): string | null {
  return normalizeIp(clientIp(req));
}
