CREATE TABLE consents (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES teams(id),
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  athlete_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('health','meal_ai','album','album_coach','bodyfat','health_diary')),
  text_version smallint NOT NULL,
  decision text NOT NULL CHECK (decision IN ('granted','declined','revoked')),
  decided_at timestamptz(3) NOT NULL DEFAULT now(),
  CONSTRAINT consents_tenant_id_id_uq UNIQUE (tenant_id, id),
  CONSTRAINT consents_athlete_fk FOREIGN KEY (tenant_id, athlete_id) REFERENCES users (tenant_id, id),
  CONSTRAINT consents_text_fk FOREIGN KEY (kind, text_version) REFERENCES consent_texts (kind, version)
);
CREATE INDEX consents_state_idx ON consents (athlete_id, kind, decided_at DESC, id DESC);
SELECT evo_enable_tenant_rls('consents', 'append');

CREATE TABLE feature_flags (
  key text PRIMARY KEY CHECK (key IN ('real_photo_ai','body_fat_estimate')),
  enabled boolean NOT NULL DEFAULT false,
  updated_at timestamptz(3) NOT NULL DEFAULT now(),
  updated_by text NOT NULL DEFAULT 'migration'
);
INSERT INTO feature_flags (key, enabled) VALUES ('real_photo_ai', false), ('body_fat_estimate', false);
REVOKE ALL ON feature_flags FROM PUBLIC, app, evo_ops;
GRANT SELECT ON feature_flags TO app, evo_ops;
GRANT UPDATE (enabled, updated_at, updated_by) ON feature_flags TO evo_ops;
-- evo:rls-exempt feature_flags tabela global de chaves, sem dado de pessoa

-- Textos vigentes (versão 1) das seis autorizações. O mesmo texto está em prisma/seed/consent-texts.v1.json.
INSERT INTO consent_texts (kind, version, body_pt, body_sha256) VALUES
 ('health', 1, 'Autorização (a), dados de saúde. Autorizo o Evo-Training a guardar as lesões e as dores que eu informar e a mostrá-las ao meu treinador vinculado, para que ele monte o meu treino com segurança. Sem esta autorização o sistema não guarda lesão nem dor, e o meu treinador precisa confirmar comigo as restrições. Posso recusar ou revogar a qualquer momento e continuo a treinar com a semana publicada. O treino complementa o acompanhamento médico e não o substitui. Este texto aguarda revisão jurídica antes de qualquer uso em produção.', sha256(convert_to('Autorização (a), dados de saúde. Autorizo o Evo-Training a guardar as lesões e as dores que eu informar e a mostrá-las ao meu treinador vinculado, para que ele monte o meu treino com segurança. Sem esta autorização o sistema não guarda lesão nem dor, e o meu treinador precisa confirmar comigo as restrições. Posso recusar ou revogar a qualquer momento e continuo a treinar com a semana publicada. O treino complementa o acompanhamento médico e não o substitui. Este texto aguarda revisão jurídica antes de qualquer uso em produção.', 'UTF8'))),
 ('health_diary', 1, 'Autorização (f), diário de saúde. Autorizo o Evo-Training a guardar as minhas refeições e as minhas medidas corporais. O meu treinador só vê esses registros se eu também mantiver a autorização (a). Ao revogar, posso manter o que já foi guardado, sem uso, ou pedir o apagamento. Este texto aguarda revisão jurídica antes de qualquer uso em produção.', sha256(convert_to('Autorização (f), diário de saúde. Autorizo o Evo-Training a guardar as minhas refeições e as minhas medidas corporais. O meu treinador só vê esses registros se eu também mantiver a autorização (a). Ao revogar, posso manter o que já foi guardado, sem uso, ou pedir o apagamento. Este texto aguarda revisão jurídica antes de qualquer uso em produção.', 'UTF8'))),
 ('meal_ai', 1, 'Autorização (b), análise de refeição por IA. Autorizo enviar a foto da minha refeição, sem nome e sem metadados, a um fornecedor de IA que pode ficar em outro país, para estimar o valor nutricional. Um fornecedor de varredura de abuso pode examinar a imagem em caráter de exceção. A estimativa pode errar e não substitui a orientação de um nutricionista. Posso revogar a qualquer momento; as próximas fotos deixam de ser enviadas. Este texto aguarda revisão jurídica antes de qualquer uso em produção.', sha256(convert_to('Autorização (b), análise de refeição por IA. Autorizo enviar a foto da minha refeição, sem nome e sem metadados, a um fornecedor de IA que pode ficar em outro país, para estimar o valor nutricional. Um fornecedor de varredura de abuso pode examinar a imagem em caráter de exceção. A estimativa pode errar e não substitui a orientação de um nutricionista. Posso revogar a qualquer momento; as próximas fotos deixam de ser enviadas. Este texto aguarda revisão jurídica antes de qualquer uso em produção.', 'UTF8'))),
 ('album', 1, 'Autorização (c), álbum de evolução. Autorizo o Evo-Training a guardar, de forma cifrada, as fotos do meu corpo que eu adicionar ao álbum, com data e ângulo. Só eu vejo as fotos, a menos que eu ative também a autorização (d). Ao revogar, posso manter as fotos sem uso ou apagá-las. Este texto aguarda revisão jurídica antes de qualquer uso em produção.', sha256(convert_to('Autorização (c), álbum de evolução. Autorizo o Evo-Training a guardar, de forma cifrada, as fotos do meu corpo que eu adicionar ao álbum, com data e ângulo. Só eu vejo as fotos, a menos que eu ative também a autorização (d). Ao revogar, posso manter as fotos sem uso ou apagá-las. Este texto aguarda revisão jurídica antes de qualquer uso em produção.', 'UTF8'))),
 ('album_coach', 1, 'Autorização (d), álbum para o meu treinador. Autorizo o meu treinador vinculado a ver as fotos do meu álbum. Cada visualização fica registrada e eu posso consultar o histórico. Esta autorização só vale enquanto a autorização (c) estiver ativa. Este texto aguarda revisão jurídica antes de qualquer uso em produção.', sha256(convert_to('Autorização (d), álbum para o meu treinador. Autorizo o meu treinador vinculado a ver as fotos do meu álbum. Cada visualização fica registrada e eu posso consultar o histórico. Esta autorização só vale enquanto a autorização (c) estiver ativa. Este texto aguarda revisão jurídica antes de qualquer uso em produção.', 'UTF8'))),
 ('bodyfat', 1, 'Autorização (e), estimativa de gordura corporal. Esta função está desligada nesta versão. Registrar esta decisão não ativa nenhuma estimativa. Este texto aguarda revisão jurídica antes de qualquer uso em produção.', sha256(convert_to('Autorização (e), estimativa de gordura corporal. Esta função está desligada nesta versão. Registrar esta decisão não ativa nenhuma estimativa. Este texto aguarda revisão jurídica antes de qualquer uso em produção.', 'UTF8')));
