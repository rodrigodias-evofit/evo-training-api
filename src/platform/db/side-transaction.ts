import { Injectable } from '@nestjs/common';
import { currentContext } from '../tenancy/context.js';
import { Db, TenantContextMissingError } from './db.js';

/**
 * Abre uma transação NOVA com a equipe do contexto, mesmo se já existe uma aberta.
 * Usada só para gravar `authz.denied`, que precisa sobreviver ao desfazer da transação principal.
 */
@Injectable()
export class SideTransaction {
  constructor(private readonly db: Db) {}
  run<T>(fn: () => Promise<T>): Promise<T> {
    const tenantId = currentContext()?.tenantId;
    if (!tenantId) throw new TenantContextMissingError();
    return this.db.asTenant(tenantId, () => this.db.transaction(fn)); // asTenant zera o tx do contexto
  }
}
