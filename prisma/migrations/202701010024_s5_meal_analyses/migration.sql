-- HIST-ET-024: estimativa de alimentos e macronutrientes de uma foto de refeição, feita pela IA. É dado de saúde (L-3).
-- A tabela não tem athlete_id: o aluno é o da refeição. A estimativa só entra na refeição quando o aluno confirma (rota 87).
-- Antes de uma foto ir para `deleting`, o gancho do módulo nutrition apaga as análises que a usam (a FK de photos impede o contrário).
-- O pedido de IA apagado (limpeza ou apagamento de conta) leva junto a análise que nasceu dele.
CREATE TABLE meal_analyses (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  meal_id uuid NOT NULL,
  photo_id uuid NOT NULL,
  ai_request_id uuid NOT NULL,
  status text NOT NULL CHECK (status IN ('pending','ready','failed','confirmed','discarded')),
  foods jsonb,
  kcal_est int,
  protein_est numeric(5,1),
  carbs_est numeric(5,1),
  fat_est numeric(5,1),
  margin_pct smallint,
  disclaimer_code text,
  failure_code text,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, meal_id) REFERENCES meals (tenant_id, id),
  FOREIGN KEY (tenant_id, photo_id) REFERENCES photos (tenant_id, id),
  FOREIGN KEY (tenant_id, ai_request_id) REFERENCES ai_requests (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX meal_analyses_meal ON meal_analyses (meal_id, created_at DESC);
-- Uma análise em andamento ou pronta por refeição. Índice parcial: fica só no SQL (o Prisma não declara índice parcial).
CREATE UNIQUE INDEX meal_analyses_one_open ON meal_analyses (meal_id) WHERE status IN ('pending','ready');
-- Gancho da foto e varredura da análise parada.
CREATE INDEX meal_analyses_photo ON meal_analyses (photo_id);
CREATE INDEX meal_analyses_pending ON meal_analyses (created_at) WHERE status = 'pending';

SELECT evo_enable_tenant_rls('meal_analyses', 'crud');
