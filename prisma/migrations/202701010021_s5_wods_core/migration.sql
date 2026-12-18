CREATE TABLE cohorts (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  updated_at timestamptz(3) NOT NULL DEFAULT now(),
  name varchar(80) NOT NULL,
  name_key text NOT NULL,
  created_by uuid NOT NULL,
  archived_at timestamptz(3),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES users (tenant_id, id)
);
CREATE UNIQUE INDEX cohorts_name_key_active ON cohorts (tenant_id, name_key) WHERE archived_at IS NULL;
CREATE TRIGGER cohorts_set_updated_at BEFORE UPDATE ON cohorts FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE cohort_members (
  tenant_id uuid NOT NULL,
  cohort_id uuid NOT NULL,
  athlete_id uuid NOT NULL,
  added_at timestamptz(3) NOT NULL DEFAULT now(),
  PRIMARY KEY (cohort_id, athlete_id),
  FOREIGN KEY (tenant_id, cohort_id) REFERENCES cohorts (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, athlete_id) REFERENCES users (tenant_id, id)
);
CREATE INDEX cohort_members_athlete ON cohort_members (athlete_id);

-- Os códigos de formato são os do motor do método (src/method, FORMAT_CODES): um vocabulário só (L-36).
CREATE TABLE wods (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  updated_at timestamptz(3) NOT NULL DEFAULT now(),
  author_id uuid NOT NULL,
  cohort_id uuid,
  title varchar(80) NOT NULL,
  format text NOT NULL CHECK (format IN ('amrap','emom','for_time','ladder_21_15_9','chipper','n_rounds','death_by','intervals','tabata','engine')),
  format_params jsonb NOT NULL DEFAULT '{}',
  time_cap_sec int CHECK (time_cap_sec IS NULL OR time_cap_sec BETWEEN 60 AND 7200),
  modality text NOT NULL CHECK (modality IN ('solo','pair','trio')),
  pair_split text CHECK (pair_split IN ('alternate','free')),
  state text NOT NULL DEFAULT 'draft' CHECK (state IN ('draft','published','archived')),
  published_at timestamptz(3),
  notes varchar(300),
  UNIQUE (tenant_id, id),
  CHECK ((modality = 'pair') = (pair_split IS NOT NULL)),
  CHECK (state = 'draft' OR published_at IS NOT NULL),
  FOREIGN KEY (tenant_id, author_id) REFERENCES users (tenant_id, id),
  FOREIGN KEY (tenant_id, cohort_id) REFERENCES cohorts (tenant_id, id)
);
CREATE INDEX wods_state_published ON wods (tenant_id, state, published_at DESC);
CREATE TRIGGER wods_set_updated_at BEFORE UPDATE ON wods FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE wod_blocks (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  wod_id uuid NOT NULL,
  position smallint NOT NULL,
  title varchar(60),
  description varchar(200),
  UNIQUE (tenant_id, id),
  UNIQUE (wod_id, position),
  FOREIGN KEY (tenant_id, wod_id) REFERENCES wods (tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE wod_movements (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  block_id uuid NOT NULL,
  position smallint NOT NULL,
  exercise_id uuid NOT NULL REFERENCES exercises (id),
  reps int,
  duration_sec int,
  distance_m int,
  calories int,
  rx_text varchar(60),
  scaled_exercise_id uuid REFERENCES exercises (id),
  scaled_text varchar(60),
  UNIQUE (tenant_id, id),
  UNIQUE (block_id, position),
  FOREIGN KEY (tenant_id, block_id) REFERENCES wod_blocks (tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE wod_results (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  client_rev int NOT NULL DEFAULT 1,
  deleted_at timestamptz(3),
  received_at timestamptz(3) NOT NULL DEFAULT now(),
  wod_id uuid NOT NULL,
  athlete_id uuid NOT NULL,
  scale text NOT NULL CHECK (scale IN ('rx','scaled')),
  result_kind text NOT NULL CHECK (result_kind IN ('time','rounds_reps','load')),
  time_ms int,
  rounds smallint,
  extra_reps smallint,
  load_kg numeric(5,1),
  performed_at timestamptz(3) NOT NULL,
  UNIQUE (tenant_id, id),
  CHECK (
    (result_kind = 'time' AND time_ms IS NOT NULL AND rounds IS NULL AND extra_reps IS NULL AND load_kg IS NULL) OR
    (result_kind = 'rounds_reps' AND rounds IS NOT NULL AND extra_reps IS NOT NULL AND time_ms IS NULL AND load_kg IS NULL) OR
    (result_kind = 'load' AND load_kg IS NOT NULL AND time_ms IS NULL AND rounds IS NULL AND extra_reps IS NULL)
  ),
  FOREIGN KEY (tenant_id, wod_id) REFERENCES wods (tenant_id, id),
  FOREIGN KEY (tenant_id, athlete_id) REFERENCES users (tenant_id, id)
);
CREATE UNIQUE INDEX wod_results_one_per_athlete ON wod_results (wod_id, athlete_id) WHERE deleted_at IS NULL;
CREATE INDEX wod_results_board ON wod_results (wod_id, scale, time_ms);

-- WOD publicado não muda. Só a passagem published -> archived é aceita.
CREATE FUNCTION wods_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.state = 'draft' THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'WOD publicado não pode ser apagado' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.state = 'draft' THEN RETURN NEW; END IF;
  IF OLD.state = 'published' AND NEW.state = 'archived'
     AND (to_jsonb(NEW) - 'state' - 'updated_at') = (to_jsonb(OLD) - 'state' - 'updated_at') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'WOD publicado não muda: duplique como rascunho' USING ERRCODE = 'insufficient_privilege';
END $$;
CREATE TRIGGER wods_immutable BEFORE UPDATE OR DELETE ON wods FOR EACH ROW EXECUTE FUNCTION wods_guard();

-- Bloco e movimento só mudam enquanto o WOD é rascunho. O gatilho olha o WOD de origem (OLD) e o de destino (NEW):
-- sem isso, mover um bloco de um WOD publicado para um rascunho alteraria o publicado.
CREATE FUNCTION wod_children_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_old uuid; v_new uuid; v_wod uuid; v_state text;
BEGIN
  IF TG_TABLE_NAME = 'wod_blocks' THEN
    IF TG_OP IN ('UPDATE', 'DELETE') THEN v_old := OLD.wod_id; END IF;
    IF TG_OP IN ('INSERT', 'UPDATE') THEN v_new := NEW.wod_id; END IF;
  ELSE
    IF TG_OP IN ('UPDATE', 'DELETE') THEN
      SELECT b.wod_id INTO v_old FROM wod_blocks b WHERE b.id = OLD.block_id;
    END IF;
    IF TG_OP IN ('INSERT', 'UPDATE') THEN
      SELECT b.wod_id INTO v_new FROM wod_blocks b WHERE b.id = NEW.block_id;
    END IF;
  END IF;
  FOREACH v_wod IN ARRAY ARRAY[v_old, v_new] LOOP
    IF v_wod IS NOT NULL THEN
      SELECT w.state INTO v_state FROM wods w WHERE w.id = v_wod;
      IF v_state IS NOT NULL AND v_state <> 'draft' THEN
        RAISE EXCEPTION 'WOD publicado não muda' USING ERRCODE = 'insufficient_privilege';
      END IF;
    END IF;
  END LOOP;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER wod_blocks_immutable BEFORE INSERT OR UPDATE OR DELETE ON wod_blocks FOR EACH ROW EXECUTE FUNCTION wod_children_guard();
CREATE TRIGGER wod_movements_immutable BEFORE INSERT OR UPDATE OR DELETE ON wod_movements FOR EACH ROW EXECUTE FUNCTION wod_children_guard();

SELECT evo_enable_tenant_rls('cohorts', 'crud');
SELECT evo_enable_tenant_rls('cohort_members', 'crud');
SELECT evo_enable_tenant_rls('wods', 'crud');
SELECT evo_enable_tenant_rls('wod_blocks', 'crud');
SELECT evo_enable_tenant_rls('wod_movements', 'crud');
SELECT evo_enable_tenant_rls('wod_results', 'crud');
