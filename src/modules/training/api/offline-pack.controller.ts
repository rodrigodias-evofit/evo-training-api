import { Controller, Get, Headers, HttpCode, Res } from '@nestjs/common';
import type { Response } from 'express';
import { CurrentActor, NoHealth, Roles } from '../../../platform/http/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { OfflinePackBuilder } from '../app/offline-pack.js';
import { OFFLINE_PACK_HEADERS } from './pack.dto.js';

/** `If-None-Match` pode trazer uma lista, `*` ou o formato fraco (`W/"..."`). */
export function etagMatches(header: string | undefined, etag: string): boolean {
  if (!header) return false;
  const quoted = OFFLINE_PACK_HEADERS.etag(etag);
  return header.split(',').map((t) => t.trim().replace(/^W\//, '')).some((t) => t === '*' || t === quoted);
}

/** Rota 63. @NoHealth(): o pacote só leva o ESTADO das autorizações, nunca dado de saúde. */
@NoHealth()
@Controller('v1')
export class OfflinePackController {
  constructor(private readonly builder: OfflinePackBuilder) {}

  @Roles('athlete')
  @Get('athletes/me/offline-pack')
  @HttpCode(200)
  async get(@CurrentActor() actor: Actor, @Headers('if-none-match') ifNoneMatch: string | undefined, @Res({ passthrough: true }) res: Response) {
    const { pack, etag } = await this.builder.build(actor);
    res.setHeader('ETag', OFFLINE_PACK_HEADERS.etag(etag));
    res.setHeader('Cache-Control', OFFLINE_PACK_HEADERS.cacheControl);
    if (etagMatches(ifNoneMatch, etag)) {
      res.status(304);
      return undefined;
    }
    return pack;
  }
}
