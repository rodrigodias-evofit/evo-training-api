CREATE TABLE athlete_profiles (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES teams(id),
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  updated_at timestamptz(3) NOT NULL DEFAULT now(),
  athlete_id uuid NOT NULL,
  goal text NULL CHECK (goal IN ('strength','hypertrophy','conditioning','weight_loss','general')),
  level text NULL CHECK (level IN ('beginner','intermediate','advanced')),
  days_per_week smallint NULL CHECK (days_per_week BETWEEN 1 AND 7),
  minutes_per_session smallint NULL CHECK (minutes_per_session BETWEEN 20 AND 180),
  show_on_board boolean NOT NULL DEFAULT false,
  updated_by uuid NULL,
  CONSTRAINT athlete_profiles_tenant_id_id_uq UNIQUE (tenant_id, id),
  CONSTRAINT athlete_profiles_athlete_uq UNIQUE (athlete_id),
  CONSTRAINT athlete_profiles_athlete_fk FOREIGN KEY (tenant_id, athlete_id) REFERENCES users (tenant_id, id),
  CONSTRAINT athlete_profiles_updated_by_fk FOREIGN KEY (tenant_id, updated_by) REFERENCES users (tenant_id, id)
);
CREATE TRIGGER athlete_profiles_updated BEFORE UPDATE ON athlete_profiles FOR EACH ROW EXECUTE FUNCTION set_updated_at();
SELECT evo_enable_tenant_rls('athlete_profiles', 'crud');

CREATE TABLE athlete_equipment (
  tenant_id uuid NOT NULL REFERENCES teams(id),
  athlete_id uuid NOT NULL,
  equipment_code text NOT NULL REFERENCES equipment_types(code),
  PRIMARY KEY (athlete_id, equipment_code),
  CONSTRAINT athlete_equipment_athlete_fk FOREIGN KEY (tenant_id, athlete_id) REFERENCES users (tenant_id, id)
);
SELECT evo_enable_tenant_rls('athlete_equipment', 'crud');

CREATE TABLE athlete_marks (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES teams(id),
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  athlete_id uuid NOT NULL,
  exercise_id uuid NOT NULL REFERENCES exercises(id),
  one_rm_kg numeric(6,2) NOT NULL CHECK (one_rm_kg > 0 AND one_rm_kg <= 999),
  measured_on date NOT NULL,
  source text NOT NULL CHECK (source IN ('tested','estimated')),
  CONSTRAINT athlete_marks_tenant_id_id_uq UNIQUE (tenant_id, id),
  CONSTRAINT athlete_marks_uq UNIQUE (athlete_id, exercise_id, measured_on),
  CONSTRAINT athlete_marks_athlete_fk FOREIGN KEY (tenant_id, athlete_id) REFERENCES users (tenant_id, id)
);
CREATE INDEX athlete_marks_current_idx ON athlete_marks (athlete_id, exercise_id, measured_on DESC);
SELECT evo_enable_tenant_rls('athlete_marks', 'crud');

CREATE TABLE injuries (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES teams(id),
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  updated_at timestamptz(3) NOT NULL DEFAULT now(),
  athlete_id uuid NOT NULL,
  region text NOT NULL CHECK (region IN ('neck','shoulder','elbow_wrist','upper_back','lower_back','hip','knee','ankle_foot','other')),  -- decisão L-30: obrigatória
  pattern_code text NULL REFERENCES movement_patterns(code),                                                                              -- opcional: só acrescenta restrição
  note varchar(300) NULL,
  status text NOT NULL CHECK (status IN ('active','closed')),
  started_on date NOT NULL,
  closed_on date NULL,
  recorded_by uuid NOT NULL,
  CONSTRAINT injuries_tenant_id_id_uq UNIQUE (tenant_id, id),
  CONSTRAINT injuries_status_dates_chk CHECK (
    (status = 'active' AND closed_on IS NULL) OR (status = 'closed' AND closed_on IS NOT NULL AND closed_on >= started_on)),
  CONSTRAINT injuries_athlete_fk FOREIGN KEY (tenant_id, athlete_id) REFERENCES users (tenant_id, id),
  CONSTRAINT injuries_recorded_by_fk FOREIGN KEY (tenant_id, recorded_by) REFERENCES users (tenant_id, id)
);
CREATE INDEX injuries_active_idx ON injuries (athlete_id) WHERE status = 'active';
CREATE UNIQUE INDEX injuries_one_active_per_region_uq ON injuries (athlete_id, region, COALESCE(pattern_code, '')) WHERE status = 'active';
CREATE TRIGGER injuries_updated BEFORE UPDATE ON injuries FOR EACH ROW EXECUTE FUNCTION set_updated_at();
SELECT evo_enable_tenant_rls('injuries', 'crud');
-- O papel app mantém DELETE: o tratador de revogação com eraseData (decisão L-43) e o apagamento da conta apagam lesões.

-- A marca só aceita exercício da base ou da mesma equipe (auditoria M1; a chave estrangeira simples ignora a equipe).
-- SECURITY DEFINER, como nos gatilhos do catálogo: a política de leitura esconde o exercício privado de outra equipe, e sem isso
-- o gatilho não o veria (ex_tenant nulo) e deixaria passar.
CREATE FUNCTION athlete_mark_exercise_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE ex_tenant uuid;
BEGIN
  SELECT tenant_id INTO ex_tenant FROM exercises WHERE id = NEW.exercise_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'exercício inexistente' USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF ex_tenant IS NOT NULL AND ex_tenant IS DISTINCT FROM NEW.tenant_id THEN
    RAISE EXCEPTION 'exercício de outra equipe' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER athlete_marks_exercise BEFORE INSERT OR UPDATE ON athlete_marks FOR EACH ROW EXECUTE FUNCTION athlete_mark_exercise_guard();
