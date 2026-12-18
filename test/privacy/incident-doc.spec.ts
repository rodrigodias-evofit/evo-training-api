// HIST-ET-027, critério 15: o procedimento de incidente existe com as oito seções, os prazos e o modelo de registro.
// Auditoria final: onde fica o registro, o canal oficial da ANPD e a comunicação complementar.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const doc = readFileSync(new URL('../../docs/incidente.md', import.meta.url), 'utf8');

describe('docs/incidente.md (critério 15)', () => {
  it('tem as oito seções, em ordem', () => {
    const sections = doc.split('\n').filter((l) => l.startsWith('## ')).map((l) => l.slice(3));
    expect(sections).toEqual([
      '1. O que é um incidente', '2. Primeiros passos (as primeiras horas)', '3. Avaliação de risco', '4. Prazos de comunicação',
      '5. O que dizer', '6. Registro', '7. Depois do incidente', '8. Contatos',
    ]);
  });

  it('cita "3 dias úteis", "5 anos" e "Conferir o prazo"', () => {
    for (const s of ['3 dias úteis', '5 anos', 'Conferir o prazo']) expect(doc).toContain(s);
  });

  it('traz o modelo de registro com 12 campos', () => {
    const model = doc.slice(doc.indexOf('Modelo de registro:'), doc.indexOf('## 7.'));
    expect(model.split('\n').filter((l) => l.startsWith('- '))).toHaveLength(12);
  });

  it('diz onde fica o registro (a definir pelo dono, acesso restrito, 5 anos), o canal da ANPD e a comunicação complementar (auditoria final)', () => {
    const sec = (n: number) => doc.split(/^## \d\. .+$/m)[n] ?? '';
    expect(sec(6)).toMatch(/Onde fica o registro: .*acesso restrito, a definir pelo dono/);
    expect(sec(6)).toMatch(/pelo menos 5 anos/);
    expect(sec(4)).toMatch(/peticionamento eletrônico do SUPER\.BR/);
    expect(sec(4)).toMatch(/Comunicação complementar/);
    expect(sec(4)).toMatch(/Conferir o prazo vigente da comunicação complementar/);
  });

  it('não traz endereço de site nem e-mail fixo: o contato vem de PRIVACY_CONTACT_NAME e PRIVACY_CONTACT_EMAIL', () => {
    expect(doc).not.toMatch(/https?:\/\//);
    expect(doc).not.toMatch(/[^\s@]+@[^\s@]+\.[a-z]{2,}/i);
    expect(doc).toContain('PRIVACY_CONTACT_EMAIL');
  });
});
