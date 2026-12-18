import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Inject, Injectable } from '@nestjs/common';
import { ENV, type Env } from '../../../platform/config/index.js';
import { CONSENT_KINDS, type ConsentKind } from '../../access/index.js';

/** Os mesmos textos da tela de autorizações (HIST-ET-010): nome e o que a autorização permite. */
const CONSENT_TEXTS: Record<ConsentKind, { label: string; description: string }> = {
  health: { label: 'Dados de saúde', description: 'Guarda as suas lesões e dores e as mostra ao seu treinador.' },
  health_diary: { label: 'Diário de saúde', description: 'Guarda as suas refeições e as suas medidas.' },
  meal_ai: { label: 'Análise de refeição por IA', description: 'Envia a foto da refeição a um fornecedor de IA para estimar o valor nutricional.' },
  album: { label: 'Álbum de evolução', description: 'Guarda as fotos de evolução que você adicionar.' },
  album_coach: { label: 'Álbum para o treinador', description: 'Deixa o seu treinador ver as fotos do seu álbum.' },
  bodyfat: { label: 'Estimativa de gordura', description: 'Permite estimar a gordura corporal. Esta função está desligada nesta versão.' },
};

/** Procura `docs/privacidade-aviso.md` subindo a partir deste arquivo (vale em `src` e em `dist`) e, por fim, na pasta de trabalho. */
function noticePath(): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 8; i += 1) {
    const f = join(dir, 'docs', 'privacidade-aviso.md');
    if (existsSync(f)) return f;
    dir = dirname(dir);
  }
  return join(process.cwd(), 'docs', 'privacidade-aviso.md');
}

/** Seções por título `## `. O texto antes do primeiro título (o título `# ` e a introdução) não vira seção. */
export function parseNotice(md: string): Array<{ title: string; body: string }> {
  const out: Array<{ title: string; body: string }> = [];
  let cur: { title: string; lines: string[] } | null = null;
  for (const line of md.split('\n')) {
    const m = /^## (.+)$/.exec(line);
    if (m) {
      if (cur) out.push({ title: cur.title, body: cur.lines.join('\n').trim() });
      cur = { title: m[1]!.trim(), lines: [] };
    } else if (cur) cur.lines.push(line);
  }
  if (cur) out.push({ title: cur.title, body: cur.lines.join('\n').trim() });
  return out;
}

/**
 * Rota 103 (HIST-ET-027): aviso de privacidade público. O texto é lido uma vez, na partida.
 * Sem PRIVACY_CONTACT_EMAIL ou sem o arquivo do aviso, a partida falha.
 */
@Injectable()
export class NoticeService {
  private readonly body: ReturnType<NoticeService['build']>;

  constructor(@Inject(ENV) env: Env) {
    this.body = this.build(env);
  }

  notice() {
    return this.body;
  }

  private build(env: Env) {
    if (!env.PRIVACY_CONTACT_EMAIL) throw new Error('PRIVACY_CONTACT_EMAIL ausente');
    const file = noticePath();
    if (!existsSync(file)) throw new Error('docs/privacidade-aviso.md ausente');
    const md = readFileSync(file, 'utf8');
    const updated = /^Atualizado em: (\d{4}-\d{2}-\d{2})$/m.exec(md)?.[1] ?? '2027-01-01';
    return {
      version: env.PRIVACY_NOTICE_VERSION,
      updatedAt: updated,
      contact: { name: env.PRIVACY_CONTACT_NAME, email: env.PRIVACY_CONTACT_EMAIL },
      sections: parseNotice(md),
      consents: CONSENT_KINDS.map((kind) => ({ kind, ...CONSENT_TEXTS[kind] })),
    };
  }
}
