/** Armazenamento de objetos (L-14): só `platform/storage` o implementa; os módulos usam só esta interface. */
export interface ObjectStore {
  put(key: string, bytes: Buffer, opts: { contentType: string }): Promise<void>;
  /** Chave inexistente: lança StorageNotFound. */
  get(key: string): Promise<Buffer>;
  /** Idempotente: apagar chave inexistente não é erro. */
  delete(key: string): Promise<void>;
  exists(key: string): Promise<boolean>;
}
export const OBJECT_STORE = Symbol('OBJECT_STORE');
export class StorageNotFound extends Error {
  constructor() {
    super('objeto não encontrado');
  }
}
/** Dependências comuns às duas implementações: o ambiente decide se chamada com transação aberta lança erro ou só avisa. */
export interface StoreDeps {
  nodeEnv: string;
  warn?: (code: string) => void;
}
