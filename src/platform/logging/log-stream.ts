import { Global, Module } from '@nestjs/common';

/** Destino das linhas de registro. Nos testes, um fluxo em memória o substitui para varrer o que a aplicação escreve. */
export const LOG_STREAM = Symbol('LOG_STREAM');
export interface LogStream {
  write(line: string): void;
}

export const stdoutLogStream: LogStream = { write: (line) => void process.stdout.write(line) };

@Global()
@Module({ providers: [{ provide: LOG_STREAM, useValue: stdoutLogStream }], exports: [LOG_STREAM] })
export class LogStreamModule {}
