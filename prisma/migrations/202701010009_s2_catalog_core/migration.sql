CREATE TABLE equipment_types (
  code text PRIMARY KEY CHECK (code ~ '^[a-z_]{2,30}$'),
  name_pt text NOT NULL,
  sort smallint NOT NULL
);
CREATE TABLE movement_patterns (
  code text PRIMARY KEY CHECK (code ~ '^[a-z_]{2,30}$'),
  name_pt text NOT NULL
);
INSERT INTO equipment_types (code, name_pt, sort) VALUES
 ('barbell','Barra',1),('plates','Anilhas',2),('rack','Rack',3),('bench','Banco',4),('pullup_bar','Barra fixa',5),
 ('dumbbell','Halteres',6),('kettlebell','Kettlebell',7),('bike','Bicicleta ergométrica',8),('rower','Remo ergômetro',9),
 ('jump_rope','Corda de pular',10),('box','Caixa de salto',11),('wall_ball','Bola de wall ball',12),('sled','Treno',13),
 ('rings','Argolas',14),('medicine_ball','Medicine ball',15),('band','Elástico',16),('treadmill','Esteira',17);
INSERT INTO movement_patterns (code, name_pt) VALUES
 ('squat','Agachar'),('hinge','Dobrar o quadril'),('lunge','Avanço'),('push_h','Empurrar na horizontal'),('push_v','Empurrar na vertical'),
 ('pull_h','Puxar na horizontal'),('pull_v','Puxar na vertical'),('carry','Carregar'),('core','Core'),('olympic','Levantamento olímpico'),
 ('jump','Salto'),('run','Corrida'),('row','Remo'),('bike','Bicicleta'),('rope','Corda'),('other','Outros');
REVOKE ALL ON equipment_types, movement_patterns FROM PUBLIC, app;
GRANT SELECT ON equipment_types, movement_patterns TO app, evo_ops;
-- evo:rls-exempt equipment_types tabela global de leitura, sem dado de pessoa
-- evo:rls-exempt movement_patterns tabela global de leitura, sem dado de pessoa

CREATE TABLE exercises (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NULL REFERENCES teams(id),
  slug text NOT NULL CHECK (slug ~ '^[a-z0-9_]{2,60}$'),
  name_pt varchar(80) NOT NULL,
  name_key text NOT NULL,
  pattern_code text NOT NULL REFERENCES movement_patterns(code),
  kind text NOT NULL CHECK (kind IN ('strength','gymnastics','cardio','accessory')),
  video_query varchar(100) NOT NULL CHECK (video_query ~ '^[a-z0-9 ]{3,80} execucao$'),
  is_technique boolean NOT NULL DEFAULT false,
  stress_regions text[] NOT NULL,                       -- regiões do corpo que o movimento carrega (decisão L-30); obrigatória
  high_impact boolean NOT NULL DEFAULT false,           -- saltos, corrida em velocidade, burpee, olímpicos (decisão L-33)
  archived_at timestamptz(3) NULL,
  created_by uuid NULL,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  CONSTRAINT exercises_slug_uq UNIQUE NULLS NOT DISTINCT (tenant_id, slug),
  CONSTRAINT exercises_name_key_uq UNIQUE NULLS NOT DISTINCT (tenant_id, name_key),
  CONSTRAINT exercises_stress_regions_chk CHECK (
    cardinality(stress_regions) >= 1
    AND stress_regions <@ ARRAY['neck','shoulder','elbow_wrist','upper_back','lower_back','hip','knee','ankle_foot']::text[]),   -- 'other' só existe em lesão (L-59)
  CONSTRAINT exercises_created_by_fk FOREIGN KEY (tenant_id, created_by) REFERENCES users (tenant_id, id)
);
CREATE INDEX exercises_pattern_idx ON exercises (pattern_code);
CREATE INDEX exercises_kind_idx ON exercises (kind);

CREATE TABLE exercise_equipment (
  tenant_id uuid NULL REFERENCES teams(id),
  exercise_id uuid NOT NULL REFERENCES exercises(id),
  equipment_code text NOT NULL REFERENCES equipment_types(code),
  PRIMARY KEY (exercise_id, equipment_code)
);
CREATE TABLE exercise_substitutes (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NULL REFERENCES teams(id),
  exercise_id uuid NOT NULL REFERENCES exercises(id),
  missing_equipment_code text NOT NULL REFERENCES equipment_types(code),
  substitute_id uuid NOT NULL REFERENCES exercises(id),
  CONSTRAINT exercise_substitutes_uq UNIQUE NULLS NOT DISTINCT (tenant_id, exercise_id, missing_equipment_code),
  CONSTRAINT exercise_substitutes_distinct_chk CHECK (substitute_id <> exercise_id)
);

-- O filho tem o mesmo tenant_id do pai (nulo = base).
-- SECURITY DEFINER: a verificação enxerga o pai e o substituto mesmo quando a política de leitura os esconderia
-- (por exemplo, exercício de outra equipe), e por isso a recusa é sempre a mesma (check_violation).
CREATE FUNCTION exercise_child_tenant_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE parent_tenant uuid;
BEGIN
  SELECT tenant_id INTO parent_tenant FROM exercises WHERE id = NEW.exercise_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'exercício inexistente' USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF parent_tenant IS DISTINCT FROM NEW.tenant_id THEN
    RAISE EXCEPTION 'tenant_id do filho difere do exercício' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER exercise_equipment_tenant BEFORE INSERT OR UPDATE ON exercise_equipment FOR EACH ROW EXECUTE FUNCTION exercise_child_tenant_guard();
CREATE TRIGGER exercise_substitutes_tenant BEFORE INSERT OR UPDATE ON exercise_substitutes FOR EACH ROW EXECUTE FUNCTION exercise_child_tenant_guard();

-- O substituto é da base (tenant nulo) ou da mesma equipe do exercício; nunca de outra equipe (auditoria M1).
CREATE FUNCTION exercise_substitute_ref_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE sub_tenant uuid;
BEGIN
  SELECT tenant_id INTO sub_tenant FROM exercises WHERE id = NEW.substitute_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'substituto inexistente' USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF sub_tenant IS NOT NULL AND sub_tenant IS DISTINCT FROM NEW.tenant_id THEN
    RAISE EXCEPTION 'substituto de outra equipe' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER exercise_substitutes_ref BEFORE INSERT OR UPDATE ON exercise_substitutes FOR EACH ROW EXECUTE FUNCTION exercise_substitute_ref_guard();

-- Política do tipo M: leitura de base e da própria equipe; escrita só da própria equipe; o operador escreve só a base.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['exercises','exercise_equipment','exercise_substitutes'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR SELECT TO app USING (tenant_id IS NULL OR tenant_id = app_tenant_id())', t || '_read', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR INSERT TO app WITH CHECK (tenant_id = app_tenant_id())', t || '_ins', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR UPDATE TO app USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id())', t || '_upd', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR DELETE TO app USING (tenant_id = app_tenant_id())', t || '_del', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR ALL TO evo_ops USING (tenant_id IS NULL) WITH CHECK (tenant_id IS NULL)', t || '_ops', t);
    EXECUTE format('REVOKE ALL ON %I FROM PUBLIC, app, evo_ops', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO app, evo_ops', t);
  END LOOP;
END $$;
-- evo:rls-exempt exercises política própria do tipo M (base visível a todas as equipes)
-- evo:rls-exempt exercise_equipment política própria do tipo M
-- evo:rls-exempt exercise_substitutes política própria do tipo M
