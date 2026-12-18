import { Injectable } from '@nestjs/common';
import type { PersonalDataParticipant } from './personal-data.js';

/**
 * Registro dos participantes de dados pessoais (L-27: classe de registro, porque o Nest não tem provedor múltiplo).
 * `register` lança se o módulo ou o `order` já existe, ou se uma tabela aparece em dois participantes (`tables` ou `keeps`).
 */
@Injectable()
export class PersonalDataRegistry {
  private readonly items: PersonalDataParticipant[] = [];

  register(p: PersonalDataParticipant): void {
    if (this.items.some((x) => x.module === p.module)) throw new Error(`participante já registrado: ${p.module}`);
    if (this.items.some((x) => x.order === p.order)) throw new Error(`ordem de participante repetida: ${p.order}`);
    const own = [...p.tables, ...p.keeps];
    if (new Set(own).size !== own.length) throw new Error(`tabela repetida no participante ${p.module}`);
    for (const t of own) {
      const other = this.items.find((x) => x.tables.includes(t) || x.keeps.includes(t));
      if (other) throw new Error(`tabela ${t} já declarada por ${other.module}`);
    }
    this.items.push(p);
  }

  /** Em ordem crescente de `order`. */
  all(): readonly PersonalDataParticipant[] {
    return [...this.items].sort((a, b) => a.order - b.order);
  }
}
