import { Inject, Injectable, Optional } from '@nestjs/common';
import { OFFLINE_PACK_SECTION, type OfflinePackSection } from './offline-pack-section.js';
import { SYNC_ENTITY_HANDLER, type SyncEntityHandler } from './sync-entity-handler.js';

/** Chaves do pacote que pertencem ao módulo `training` (HIST-ET-018). Nenhuma seção de outro módulo pode usá-las. */
export const RESERVED_PACK_KEYS: readonly string[] = ['schemaVersion', 'generatedAt', 'team', 'athlete', 'profile', 'consents', 'weeks', 'exercises', 'recentSessions'];
const PACK_KEY = /^[a-z][A-Za-z0-9]{0,29}$/;

/** Cada módulo chama `register` no `onModuleInit`. O token SYNC_ENTITY_HANDLER serve só para um teste injetar uma lista pronta (L-27). */
@Injectable()
export class SyncRegistry {
  private readonly map = new Map<string, SyncEntityHandler>();
  constructor(@Optional() @Inject(SYNC_ENTITY_HANDLER) initial: SyncEntityHandler[] = []) {
    initial.forEach((h) => this.register(h));
  }
  /** Tratador duplicado para a mesma entidade é erro de programa: o segundo nunca substitui o primeiro em silêncio. */
  register(h: SyncEntityHandler): void {
    if (this.map.has(h.entity)) throw new Error(`tratador duplicado: ${h.entity}`);
    this.map.set(h.entity, h);
  }
  get(entity: string): SyncEntityHandler | undefined {
    return this.map.get(entity);
  }
}

@Injectable()
export class OfflinePackRegistry {
  private readonly list: OfflinePackSection[] = [];
  constructor(@Optional() @Inject(OFFLINE_PACK_SECTION) initial: OfflinePackSection[] = []) {
    initial.forEach((s) => this.register(s));
  }
  register(s: OfflinePackSection): void {
    if (RESERVED_PACK_KEYS.includes(s.key)) throw new Error(`chave reservada do pacote: ${s.key}`);
    if (!PACK_KEY.test(s.key)) throw new Error(`chave de seção inválida: ${s.key}`);
    if (this.list.some((x) => x.key === s.key)) throw new Error(`seção duplicada: ${s.key}`);
    this.list.push(s);
  }
  sections(): readonly OfflinePackSection[] {
    return this.list;
  }
}
