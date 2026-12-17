import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Params } from 'nestjs-pino';
import { currentContext } from '../tenancy/context.js';
import type { LogStream } from './log-stream.js';

/** Lista fechada de campos que o registro pode ter. `msg` leva só texto fixo, nunca dado do pedido. */
export const ALLOWED_LOG_FIELDS = [
  'time',
  'level',
  'msg',
  'requestId',
  'method',
  'route',
  'status',
  'durationMs',
  'tenantId',
  'userId',
  'errorCode',
] as const;

const allowed = new Set<string>(ALLOWED_LOG_FIELDS);
export const pickAllowed = (obj: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(obj).filter(([k]) => allowed.has(k)));

type Req = IncomingMessage & { route?: { path?: string }; baseUrl?: string };

const httpFields = (req: Req, res: ServerResponse, ms?: number, errorCode?: string) => {
  const ctx = currentContext();
  return pickAllowed({
    requestId: ctx?.requestId,
    method: req.method,
    route: req.route?.path ? `${req.baseUrl ?? ''}${req.route.path}` : undefined, // nunca a URL com query
    status: res.statusCode,
    durationMs: ms,
    tenantId: ctx?.tenantId,
    userId: ctx?.actor?.userId,
    errorCode,
  });
};

export function buildLoggerParams(level: string, stream?: LogStream): Params {
  const options = {
      level,
      base: null, // sem pid nem hostname
      redact: ['req.headers.authorization', 'req.headers.cookie', 'req.headers["x-evo-web-key"]'],
      formatters: {
        level: (label: string) => ({ level: label }),
        log: (obj: Record<string, unknown>) => pickAllowed(obj),
      },
      // Os objetos de req e res não entram: nem cabeçalho, nem corpo, nem IP.
      serializers: { req: () => undefined, res: () => undefined, err: () => undefined },
      autoLogging: { ignore: (req: IncomingMessage) => req.url === '/healthz' || req.url === '/readyz' },
      customSuccessMessage: () => 'request',
      customErrorMessage: () => 'request',
      customSuccessObject: (req: IncomingMessage, res: ServerResponse, val: { responseTime?: number }) =>
        httpFields(req as Req, res, val.responseTime),
      customErrorObject: (req: IncomingMessage, res: ServerResponse, _err: Error, val: { responseTime?: number }) =>
        httpFields(req as Req, res, val.responseTime, 'INTERNAL'),
      genReqId: () => currentContext()?.requestId ?? '',
  };
  return { pinoHttp: stream ? [options, stream] : options } as Params;
}
