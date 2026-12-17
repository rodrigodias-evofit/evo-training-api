import { Global, Module } from '@nestjs/common';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/config.schema.js';
import { LocalDiskStore } from './local-disk.store.js';
import { OBJECT_STORE, type ObjectStore } from './object-store.js';
import { S3Store } from './s3.store.js';

/** STORAGE_DRIVER escolhe a implementação; quem consome injeta só OBJECT_STORE. */
export function createObjectStore(env: Env): ObjectStore {
  const deps = { nodeEnv: env.NODE_ENV };
  if (env.STORAGE_DRIVER === 's3') {
    // O esquema de ambiente já derrubou a partida sem estas variáveis.
    return new S3Store({ bucket: env.S3_BUCKET!, region: env.S3_REGION!, accessKeyId: env.S3_ACCESS_KEY_ID!, secretAccessKey: env.S3_SECRET_ACCESS_KEY!, endpoint: env.S3_ENDPOINT }, deps);
  }
  return new LocalDiskStore(env.STORAGE_DIR, deps);
}

@Global()
@Module({ providers: [{ provide: OBJECT_STORE, inject: [ENV], useFactory: createObjectStore }], exports: [OBJECT_STORE] })
export class StorageModule {}
