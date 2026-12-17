// HIST-ET-017, critério 10: nome do arquivo.
import { describe, expect, it } from 'vitest';
import { pdfFileName } from '../../src/modules/weeks/app/pdf-body.js';

const RE = /^[A-Za-z0-9_]{1,80}\.pdf$/;

describe('pdfFileName', () => {
  it.each([
    ['Aluno Exemplo', 3, 'Aluno_Exemplo_Sem_3.pdf'],
    ['José da Conceição', 1, 'Jose_da_Conceicao_Sem_1.pdf'],
    ['  Ana   Maria  ', 12, 'Ana_Maria_Sem_12.pdf'],
    ['Aluno O\'Neil-Souza', 2, 'Aluno_O_Neil_Souza_Sem_2.pdf'],
    ['日本語 😀', 4, 'Aluno_Sem_4.pdf'], // nome sem letra latina: nome genérico
    ['', 5, 'Aluno_Sem_5.pdf'],
  ])('%j na semana %i vira %s', (name, n, want) => {
    const f = pdfFileName(name, n);
    expect(f).toBe(want);
    expect(f).toMatch(RE);
  });
  it('nome comprido: o nome tem no máximo 60 caracteres, não termina em "_" e o arquivo casa com o padrão', () => {
    const f = pdfFileName('Maria '.repeat(30), 20);
    expect(f).toMatch(RE);
    expect(f.length).toBeLessThanOrEqual(60 + '_Sem_20.pdf'.length);
    expect(f).not.toContain('__');
  });
  it('nunca tem espaço, acento nem barra', () => {
    for (const n of ['A B', 'Á É Í Õ Ü', '../etc/passwd', 'a/b\\c', 'x.pdf']) expect(pdfFileName(n, 1)).toMatch(RE);
  });
});
