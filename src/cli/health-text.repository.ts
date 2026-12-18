import { Prisma } from '../generated/prisma/client.js';
import type { HealthTextField } from '../platform/crypto/index.js';
import type { Db } from '../platform/db/index.js';

/**
 * SQL dos comandos de texto de saúde (cifrar o antigo, conferir, trocar a chave, voltar ao texto puro). Roda na transação atual,
 * com a equipe no contexto (papel `app`, RLS). Tabela e coluna vêm só de `HEALTH_TEXT_FIELDS`: nenhum nome vem de fora.
 * As colunas de texto puro só existem entre a 031 e a 032 (ou depois da descida da 032).
 */
export class HealthTextRepository {
  constructor(private readonly db: Db) {}

  private ids(f: HealthTextField) {
    return { t: Prisma.raw(f.table), plain: Prisma.raw(f.plain), enc: Prisma.raw(f.enc), live: Prisma.raw(f.table === 'meals' ? 'AND deleted_at IS NULL' : '') };
  }

  /** A coluna de texto puro do campo existe neste banco? */
  async hasPlain(f: HealthTextField): Promise<boolean> {
    const r = await this.db.client().$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM information_schema.columns WHERE table_schema = 'public' AND table_name = ${f.table} AND column_name = ${f.plain}`;
    return r[0]!.n > 0;
  }

  /** Linhas com texto puro e sem a versão cifrada. Lápide de refeição fica de fora: ela não guarda descrição. */
  pendingEncrypt(f: HealthTextField, after: string, limit: number): Promise<{ id: string; plain: string }[]> {
    const x = this.ids(f);
    return this.db.client().$queryRaw`
      SELECT id, ${x.plain}::text AS plain FROM ${x.t}
      WHERE ${x.plain} IS NOT NULL AND ${x.enc} IS NULL ${x.live} AND id > ${after}::uuid ORDER BY id LIMIT ${limit}::int`;
  }

  /** Grava a versão cifrada só se a linha ainda está sem ela e com o mesmo texto lido. Devolve 1 ou 0. */
  setEnc(f: HealthTextField, id: string, plain: string, enc: Buffer): Promise<number> {
    const x = this.ids(f);
    return this.db.client().$executeRaw`
      UPDATE ${x.t} SET ${x.enc} = ${enc}::bytea WHERE id = ${id}::uuid AND ${x.enc} IS NULL AND ${x.plain}::text = ${plain}`;
  }

  /** Linhas com texto puro, para conferir a versão cifrada. */
  toVerify(f: HealthTextField, after: string, limit: number): Promise<{ id: string; plain: string; enc: Uint8Array | null }[]> {
    const x = this.ids(f);
    return this.db.client().$queryRaw`
      SELECT id, ${x.plain}::text AS plain, ${x.enc} AS enc FROM ${x.t}
      WHERE ${x.plain} IS NOT NULL ${x.live} AND id > ${after}::uuid ORDER BY id LIMIT ${limit}::int`;
  }

  /** Valores cifrados com versão de chave diferente da atual (bytes 2 e 3 do valor). */
  staleVersion(f: HealthTextField, current: number, after: string, limit: number): Promise<{ id: string; enc: Uint8Array }[]> {
    const x = this.ids(f);
    return this.db.client().$queryRaw`
      SELECT id, ${x.enc} AS enc FROM ${x.t}
      WHERE ${x.enc} IS NOT NULL AND get_byte(${x.enc}, 1) * 256 + get_byte(${x.enc}, 2) <> ${current}::int AND id > ${after}::uuid
      ORDER BY id LIMIT ${limit}::int`;
  }

  /** Troca o valor cifrado só se a linha ainda tem o lido. Devolve 1 ou 0. */
  replaceEnc(f: HealthTextField, id: string, old: Uint8Array, next: Buffer): Promise<number> {
    const x = this.ids(f);
    return this.db.client().$executeRaw`UPDATE ${x.t} SET ${x.enc} = ${next}::bytea WHERE id = ${id}::uuid AND ${x.enc} = ${Buffer.from(old)}::bytea`;
  }

  /** Volta de versão: linhas com valor cifrado e coluna de texto puro vazia. */
  toRestore(f: HealthTextField, after: string, limit: number): Promise<{ id: string; enc: Uint8Array }[]> {
    const x = this.ids(f);
    return this.db.client().$queryRaw`
      SELECT id, ${x.enc} AS enc FROM ${x.t} WHERE ${x.enc} IS NOT NULL AND ${x.plain} IS NULL AND id > ${after}::uuid ORDER BY id LIMIT ${limit}::int`;
  }

  setPlain(f: HealthTextField, id: string, plain: string): Promise<number> {
    const x = this.ids(f);
    const value = f.json ? Prisma.sql`${plain}::jsonb` : Prisma.sql`${plain}::text`;
    return this.db.client().$executeRaw`UPDATE ${x.t} SET ${x.plain} = ${value} WHERE id = ${id}::uuid AND ${x.plain} IS NULL`;
  }
}
