-- HIST-ET-018: sessões, séries e alertas de dor do aluno. O id vem do aparelho (UUID v7 gerado lá), por isso as três tabelas não têm DEFAULT no id.
CREATE TABLE workout_sessions (
  id uuid NOT NULL,
  tenant_id uuid NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  athlete_id uuid NOT NULL,
  week_version_id uuid NOT NULL,
  day_index smallint NOT NULL,
  device_id uuid NOT NULL,
  started_at timestamptz(3) NOT NULL,
  finished_at timestamptz(3) NULL,
  effort_rpe numeric(3,1) NULL,
  note varchar(500) NULL,
  client_rev integer NOT NULL DEFAULT 1,
  deleted_at timestamptz(3) NULL,
  received_at timestamptz(3) NOT NULL DEFAULT now(),
  CONSTRAINT workout_sessions_pkey PRIMARY KEY (id),
  CONSTRAINT workout_sessions_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT workout_sessions_day_check CHECK (day_index BETWEEN 1 AND 7),
  CONSTRAINT workout_sessions_effort_check CHECK (effort_rpe IS NULL OR effort_rpe BETWEEN 1 AND 10),
  CONSTRAINT workout_sessions_finish_check CHECK (finished_at IS NULL OR finished_at >= started_at),
  CONSTRAINT workout_sessions_athlete_fkey FOREIGN KEY (tenant_id, athlete_id) REFERENCES users (tenant_id, id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT workout_sessions_version_fkey FOREIGN KEY (tenant_id, week_version_id) REFERENCES week_versions (tenant_id, id) ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX workout_sessions_athlete_started_idx ON workout_sessions (athlete_id, started_at DESC);
CREATE INDEX workout_sessions_tenant_version_idx ON workout_sessions (tenant_id, week_version_id);

CREATE TABLE workout_sets (
  id uuid NOT NULL,
  tenant_id uuid NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  athlete_id uuid NOT NULL,
  session_id uuid NOT NULL,
  week_item_id uuid NULL,
  exercise_id uuid NOT NULL REFERENCES exercises (id) ON DELETE RESTRICT,
  set_no smallint NOT NULL,
  load_kg numeric(5,1) NULL,
  reps smallint NULL,
  rpe numeric(3,1) NULL,
  done boolean NOT NULL DEFAULT false,
  performed_at timestamptz(3) NOT NULL,
  client_rev integer NOT NULL DEFAULT 1,
  deleted_at timestamptz(3) NULL,
  received_at timestamptz(3) NOT NULL DEFAULT now(),
  CONSTRAINT workout_sets_pkey PRIMARY KEY (id),
  CONSTRAINT workout_sets_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT workout_sets_load_check CHECK (load_kg IS NULL OR load_kg BETWEEN 0 AND 999),
  CONSTRAINT workout_sets_reps_check CHECK (reps IS NULL OR reps BETWEEN 0 AND 999),
  CONSTRAINT workout_sets_rpe_check CHECK (rpe IS NULL OR rpe BETWEEN 1 AND 10),
  CONSTRAINT workout_sets_setno_check CHECK (set_no BETWEEN 1 AND 99),
  CONSTRAINT workout_sets_athlete_fkey FOREIGN KEY (tenant_id, athlete_id) REFERENCES users (tenant_id, id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT workout_sets_session_fkey FOREIGN KEY (tenant_id, session_id) REFERENCES workout_sessions (tenant_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT workout_sets_item_fkey FOREIGN KEY (tenant_id, week_item_id) REFERENCES week_items (tenant_id, id) ON DELETE SET NULL (week_item_id) ON UPDATE CASCADE
);
CREATE INDEX workout_sets_session_setno_idx ON workout_sets (session_id, set_no);
CREATE INDEX workout_sets_athlete_exercise_idx ON workout_sets (athlete_id, exercise_id, performed_at DESC);
CREATE UNIQUE INDEX workout_sets_item_setno_uq ON workout_sets (session_id, week_item_id, set_no) WHERE week_item_id IS NOT NULL AND deleted_at IS NULL;

CREATE TABLE pain_alerts (
  id uuid NOT NULL,
  tenant_id uuid NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  athlete_id uuid NOT NULL,
  session_id uuid NOT NULL,
  exercise_id uuid NOT NULL REFERENCES exercises (id) ON DELETE RESTRICT,
  note varchar(300) NULL,
  seen_at timestamptz(3) NULL,
  seen_by uuid NULL,
  client_rev integer NOT NULL DEFAULT 1,
  deleted_at timestamptz(3) NULL,
  received_at timestamptz(3) NOT NULL DEFAULT now(),
  CONSTRAINT pain_alerts_pkey PRIMARY KEY (id),
  CONSTRAINT pain_alerts_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT pain_alerts_athlete_fkey FOREIGN KEY (tenant_id, athlete_id) REFERENCES users (tenant_id, id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT pain_alerts_session_fkey FOREIGN KEY (tenant_id, session_id) REFERENCES workout_sessions (tenant_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT pain_alerts_seen_by_fkey FOREIGN KEY (tenant_id, seen_by) REFERENCES users (tenant_id, id) ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX pain_alerts_unseen_idx ON pain_alerts (tenant_id, created_at) WHERE seen_at IS NULL;

SELECT evo_enable_tenant_rls('workout_sessions', 'crud');
SELECT evo_enable_tenant_rls('workout_sets', 'crud');
SELECT evo_enable_tenant_rls('pain_alerts', 'crud');
