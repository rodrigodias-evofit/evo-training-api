#!/usr/bin/env node
// Gera contract/openapi.json com as rotas públicas desta história. Rodará o Swagger do Nest quando houver módulos.
// Uso: node scripts/openapi-build.mjs [--check]
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const version = readFileSync(join(root, 'contract', 'VERSION'), 'utf8').trim();
const doc = {
  openapi: '3.1.0',
  info: { title: 'Evo-Training API', version },
  paths: {
    '/healthz': {
      get: {
        operationId: 'healthz',
        summary: 'A API está de pé',
        responses: {
          200: {
            description: 'ok',
            content: { 'application/json': { schema: { type: 'object', required: ['ok'], properties: { ok: { type: 'boolean', const: true } } } } },
          },
        },
      },
    },
    '/readyz': {
      get: {
        operationId: 'readyz',
        summary: 'A API está pronta (banco responde)',
        responses: {
          200: {
            description: 'pronta',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['db', 'queue'],
                  properties: { db: { type: 'boolean', const: true }, queue: { type: 'null' } },
                },
              },
            },
          },
          503: {
            description: 'banco indisponível',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['db', 'queue'],
                  properties: { db: { type: 'boolean', const: false }, queue: { type: 'null' } },
                },
              },
            },
          },
        },
      },
    },
  },
};
const text = `${JSON.stringify(doc, null, 2)}\n`;
const file = join(root, 'contract', 'openapi.json');
if (process.argv.includes('--check')) {
  if (readFileSync(file, 'utf8') !== text) { console.error('contract/openapi.json desatualizado: rode yarn openapi:build'); process.exit(1); }
} else writeFileSync(file, text);
