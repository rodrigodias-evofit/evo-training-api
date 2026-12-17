// Seção que um módulo acrescenta ao pacote sem internet (`GET /v1/athletes/me/offline-pack`). A chave vira `pack[section.key]`.
export interface OfflinePackSection { readonly key: string; build(athleteId: string): Promise<unknown> }
export const OFFLINE_PACK_SECTION = Symbol('OFFLINE_PACK_SECTION');
