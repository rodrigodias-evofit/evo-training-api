-- HIST-ET-013: árvore da semana (semana, versão, dia, bloco, item). O vocabulário é o de src/method (L-36).
CREATE TABLE weeks (
  id uuid NOT NULL DEFAULT uuidv7(),
  tenant_id uuid NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  updated_at timestamptz(3) NOT NULL DEFAULT now(),
  athlete_id uuid NOT NULL,
  coach_id uuid NOT NULL,
  start_date date NOT NULL,
  CONSTRAINT weeks_pkey PRIMARY KEY (id),
  CONSTRAINT weeks_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT weeks_athlete_start_key UNIQUE (athlete_id, start_date),
  CONSTRAINT weeks_athlete_fkey FOREIGN KEY (tenant_id, athlete_id) REFERENCES users (tenant_id, id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT weeks_coach_fkey FOREIGN KEY (tenant_id, coach_id) REFERENCES users (tenant_id, id) ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX weeks_athlete_start_idx ON weeks (athlete_id, start_date DESC);

CREATE TABLE week_versions (
  id uuid NOT NULL DEFAULT uuidv7(),
  tenant_id uuid NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  updated_at timestamptz(3) NOT NULL DEFAULT now(),
  week_id uuid NOT NULL,
  version_no integer NOT NULL,
  state text NOT NULL,
  intent text NOT NULL,
  phase text NOT NULL,
  source text NOT NULL,
  started_from text NOT NULL,
  method_version text NOT NULL,
  ai_request_id uuid NULL,
  created_by uuid NOT NULL,
  approved_by uuid NULL,
  approved_at timestamptz(3) NULL,
  published_at timestamptz(3) NULL,
  delivered_at timestamptz(3) NULL,
  change_summary varchar(2000) NULL,
  warnings_ack jsonb NOT NULL DEFAULT '[]',
  revision integer NOT NULL DEFAULT 1,
  restriction_confirmed_by uuid NULL,
  restriction_confirmed_at timestamptz(3) NULL,
  CONSTRAINT week_versions_pkey PRIMARY KEY (id),
  CONSTRAINT week_versions_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT week_versions_week_no_key UNIQUE (week_id, version_no),
  CONSTRAINT week_versions_state_check CHECK (state IN ('draft','in_review','published','archived')),
  CONSTRAINT week_versions_intent_check CHECK (intent IN ('progredir','pico','segurar','progredir_carga_volume','deload','readaptacao','renovar')),
  CONSTRAINT week_versions_phase_check CHECK (phase IN ('readaptacao','base','progressao','pico','deload','recomeco')),
  CONSTRAINT week_versions_source_check CHECK (source IN ('ai','manual','copy')),
  CONSTRAINT week_versions_started_from_check CHECK (started_from IN ('previous','ai','empty')),
  CONSTRAINT week_versions_approved_check CHECK (state NOT IN ('published','archived') OR approved_by IS NOT NULL),
  CONSTRAINT week_versions_revision_check CHECK (revision >= 1),
  CONSTRAINT week_versions_week_fkey FOREIGN KEY (tenant_id, week_id) REFERENCES weeks (tenant_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT week_versions_ai_fkey FOREIGN KEY (tenant_id, ai_request_id) REFERENCES ai_requests (tenant_id, id) ON DELETE SET NULL (ai_request_id) ON UPDATE CASCADE,
  CONSTRAINT week_versions_created_by_fkey FOREIGN KEY (tenant_id, created_by) REFERENCES users (tenant_id, id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT week_versions_approved_by_fkey FOREIGN KEY (tenant_id, approved_by) REFERENCES users (tenant_id, id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT week_versions_restriction_by_fkey FOREIGN KEY (tenant_id, restriction_confirmed_by) REFERENCES users (tenant_id, id) ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX week_versions_one_published ON week_versions (week_id) WHERE state = 'published';
CREATE UNIQUE INDEX week_versions_one_open ON week_versions (week_id) WHERE state IN ('draft','in_review');
-- Um pedido de IA gera no máximo uma versão: trabalho repetido não grava duas árvores.
CREATE UNIQUE INDEX week_versions_ai_request_uq ON week_versions (ai_request_id) WHERE ai_request_id IS NOT NULL;
CREATE INDEX week_versions_tenant_state_idx ON week_versions (tenant_id, state);

CREATE TABLE week_days (
  id uuid NOT NULL DEFAULT uuidv7(),
  tenant_id uuid NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  version_id uuid NOT NULL,
  day_index smallint NOT NULL,
  title varchar(40) NULL,
  parts smallint NOT NULL DEFAULT 1,
  CONSTRAINT week_days_pkey PRIMARY KEY (id),
  CONSTRAINT week_days_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT week_days_version_day_key UNIQUE (version_id, day_index),
  CONSTRAINT week_days_index_check CHECK (day_index BETWEEN 1 AND 7),
  CONSTRAINT week_days_parts_check CHECK (parts BETWEEN 1 AND 2),
  CONSTRAINT week_days_version_fkey FOREIGN KEY (tenant_id, version_id) REFERENCES week_versions (tenant_id, id) ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE week_blocks (
  id uuid NOT NULL DEFAULT uuidv7(),
  tenant_id uuid NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  day_id uuid NOT NULL,
  part smallint NOT NULL DEFAULT 1,
  position smallint NOT NULL,
  kind text NOT NULL,
  title varchar(60) NULL,
  format text NULL,
  format_params jsonb NOT NULL DEFAULT '{}',
  description varchar(200) NULL,
  CONSTRAINT week_blocks_pkey PRIMARY KEY (id),
  CONSTRAINT week_blocks_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT week_blocks_pos_key UNIQUE (day_id, part, position),
  CONSTRAINT week_blocks_part_check CHECK (part BETWEEN 1 AND 2),
  CONSTRAINT week_blocks_kind_check CHECK (kind IN ('warmup','core','skill','strength','metcon','accessory','cooldown','recovery')),
  CONSTRAINT week_blocks_format_check CHECK (format IS NULL OR format IN ('amrap','emom','for_time','ladder_21_15_9','chipper','n_rounds','death_by','intervals','tabata','engine')),
  CONSTRAINT week_blocks_day_fkey FOREIGN KEY (tenant_id, day_id) REFERENCES week_days (tenant_id, id) ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE week_items (
  id uuid NOT NULL DEFAULT uuidv7(),
  tenant_id uuid NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  block_id uuid NOT NULL,
  position smallint NOT NULL,
  exercise_id uuid NOT NULL,
  sets smallint NULL,
  reps smallint NULL,
  per_side boolean NOT NULL DEFAULT false,
  duration_sec integer NULL,
  distance_m integer NULL,
  calories integer NULL,
  load_kind text NOT NULL DEFAULT 'none',
  load_value numeric(6,2) NULL,
  rpe numeric(3,1) NULL,
  note varchar(120) NULL,
  origin text NOT NULL,
  change_field text NULL,
  change_from numeric(6,2) NULL,
  change_to numeric(6,2) NULL,
  change_state text NULL,
  retest_recommended boolean NOT NULL DEFAULT false,
  CONSTRAINT week_items_pkey PRIMARY KEY (id),
  CONSTRAINT week_items_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT week_items_pos_key UNIQUE (block_id, position),
  CONSTRAINT week_items_load_kind_check CHECK (load_kind IN ('none','pct_1rm','rpe','kg')),
  CONSTRAINT week_items_origin_check CHECK (origin IN ('ai','coach')),
  CONSTRAINT week_items_change_field_check CHECK (change_field IS NULL OR change_field IN ('pct_1rm','rpe')),
  CONSTRAINT week_items_change_state_check CHECK (change_state IS NULL OR change_state IN ('pending','confirmed','reverted')),
  CONSTRAINT week_items_pct_check CHECK (load_kind <> 'pct_1rm' OR load_value BETWEEN 1 AND 130),
  CONSTRAINT week_items_rpe_check CHECK (load_kind <> 'rpe' OR load_value BETWEEN 1 AND 10),
  CONSTRAINT week_items_kg_check CHECK (load_kind <> 'kg' OR load_value BETWEEN 0 AND 999),
  CONSTRAINT week_items_change_check CHECK (change_state IS NULL OR (change_field IS NOT NULL AND change_from IS NOT NULL AND change_to IS NOT NULL)),
  CONSTRAINT week_items_block_fkey FOREIGN KEY (tenant_id, block_id) REFERENCES week_blocks (tenant_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT week_items_exercise_fkey FOREIGN KEY (exercise_id) REFERENCES exercises (id) ON DELETE RESTRICT ON UPDATE NO ACTION
);
CREATE INDEX week_items_exercise_idx ON week_items (exercise_id);

-- exercises.tenant_id pode ser nulo (catálogo geral): não há chave composta. Este gatilho fecha o buraco por SQL direto.
-- SECURITY DEFINER, como nos gatilhos do catálogo: a política de leitura esconde o exercício privado de outra equipe.
CREATE FUNCTION week_items_exercise_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE ex_tenant uuid;
BEGIN
  SELECT tenant_id INTO ex_tenant FROM exercises WHERE id = NEW.exercise_id;
  IF NOT FOUND OR (ex_tenant IS NOT NULL AND ex_tenant IS DISTINCT FROM NEW.tenant_id) THEN
    RAISE EXCEPTION 'week_items.exercise_id fora do catálogo da equipe' USING ERRCODE = '23503'; -- foreign_key_violation
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER week_items_exercise_guard BEFORE INSERT OR UPDATE OF exercise_id, tenant_id ON week_items FOR EACH ROW EXECUTE FUNCTION week_items_exercise_guard();

CREATE TRIGGER weeks_set_updated_at BEFORE UPDATE ON weeks FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER week_versions_set_updated_at BEFORE UPDATE ON week_versions FOR EACH ROW EXECUTE FUNCTION set_updated_at();

SELECT evo_enable_tenant_rls('weeks', 'crud');
SELECT evo_enable_tenant_rls('week_versions', 'crud');
SELECT evo_enable_tenant_rls('week_days', 'crud');
SELECT evo_enable_tenant_rls('week_blocks', 'crud');
SELECT evo_enable_tenant_rls('week_items', 'crud');
