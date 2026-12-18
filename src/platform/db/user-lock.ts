import type { Db } from './db.js';

/**
 * Trava de leitura (`FOR SHARE`) na linha do usuário, dentro da transação aberta. Devolve `false` se o usuário não está `active`.
 * Enquanto a transação dura, o pedido de apagamento da conta (`UPDATE users SET status = 'erasing'`) espera por ela.
 * Assim a escrita do aluno termina antes de o apagamento começar, ou vê o usuário fora de `active` e não grava nada.
 */
export async function holdActiveUser(db: Db, userId: string): Promise<boolean> {
  const r = await db.client().$queryRaw<{ one: number }[]>`SELECT 1 AS one FROM users WHERE id = ${userId}::uuid AND status = 'active' FOR SHARE`;
  return r.length > 0;
}
