import { Module } from '@nestjs/common';
import { LoggerModule } from 'nestjs-pino';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/config.schema.js';
import { LOG_STREAM, LogStreamModule, type LogStream } from './log-stream.js';
import { buildLoggerParams } from './logging.js';

@Module({
  imports: [
    LogStreamModule,
    LoggerModule.forRootAsync({
      imports: [LogStreamModule],
      inject: [ENV, LOG_STREAM],
      useFactory: (env: Env, stream: LogStream) => buildLoggerParams(env.LOG_LEVEL, stream),
    }),
  ],
})
export class LoggingModule {}
