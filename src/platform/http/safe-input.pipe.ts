import { Injectable, type ArgumentMetadata } from '@nestjs/common';
import { ZodValidationPipe } from 'nestjs-zod';
import { AppError } from '../errors/app-error.js';

/** Procura o caractere nulo em qualquer profundidade. Sem recursão: corpo muito aninhado não estoura a pilha. */
export function hasNul(value: unknown): boolean {
  const stack: unknown[] = [value];
  while (stack.length > 0) {
    const v = stack.pop();
    if (typeof v === 'string') {
      if (v.includes('\u0000')) return true;
    } else if (v !== null && typeof v === 'object') {
      for (const [k, item] of Object.entries(v)) stack.push(k, item);
    }
  }
  return false;
}

/** Validação de toda entrada (corpo, busca e caminho). O PostgreSQL não grava o caractere nulo: sem esta recusa ele viraria erro 500. */
@Injectable()
export class SafeInputPipe extends ZodValidationPipe {
  override transform(value: unknown, metadata: ArgumentMetadata): unknown {
    if (metadata.type !== 'custom' && hasNul(value)) throw new AppError('VALIDATION_FAILED', 400);
    return super.transform(value, metadata);
  }
}
