/** Porta de leitura das chaves gerais. O módulo `features` a implementa; os outros módulos só a injetam (sem importar `features`). */
export type FlagKey = 'real_photo_ai' | 'body_fat_estimate';
export const FLAG_READER = Symbol('FLAG_READER');
export interface FlagReader {
  isEnabled(key: FlagKey): Promise<boolean>;
}
