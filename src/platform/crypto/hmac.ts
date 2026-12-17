import { createHmac } from 'node:crypto';

/** Chave de bloqueio de login. O e-mail (ou 'ip:<IP truncado>') nunca é gravado, só este HMAC. */
export const hmacEmail = (email: string, key: string): Buffer =>
  createHmac('sha256', key).update(email.trim().toLowerCase()).digest();
