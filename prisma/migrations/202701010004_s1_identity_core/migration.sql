CREATE TABLE teams (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  name varchar(80) NOT NULL,
  name_key text NOT NULL,
  accent_hex char(7) NULL,
  status text NOT NULL DEFAULT 'active',
  ai_limit_micro bigint NOT NULL DEFAULT 20000000,
  timezone text NOT NULL DEFAULT 'America/Sao_Paulo',
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  CONSTRAINT teams_name_key_uq UNIQUE (name_key),
  CONSTRAINT teams_accent_chk CHECK (accent_hex IS NULL OR accent_hex ~ '^#[0-9A-Fa-f]{6}$'),
  CONSTRAINT teams_status_chk CHECK (status IN ('active','suspended')),
  CONSTRAINT teams_ai_limit_chk CHECK (ai_limit_micro >= 0)
);
SELECT evo_enable_tenant_rls('teams', 'crud', 'id');
REVOKE DELETE ON teams FROM app;

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES teams(id),
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  updated_at timestamptz(3) NOT NULL DEFAULT now(),
  email varchar(254) NOT NULL,
  name varchar(120) NOT NULL,
  password_hash text NULL,
  is_admin boolean NOT NULL DEFAULT false,
  is_coach boolean NOT NULL DEFAULT false,
  is_athlete boolean NOT NULL DEFAULT false,
  birth_date date NULL,
  status text NOT NULL DEFAULT 'active',
  last_login_at timestamptz(3) NULL,
  CONSTRAINT users_tenant_id_id_uq UNIQUE (tenant_id, id),
  CONSTRAINT users_email_uq UNIQUE (email),
  CONSTRAINT users_email_lower_chk CHECK (email = lower(email)),
  CONSTRAINT users_status_chk CHECK (status IN ('active','disabled','erasing','erased')),   -- 'erasing' = apagamento em andamento (decisão L-42)
  CONSTRAINT users_athlete_alone_chk CHECK (NOT is_athlete OR NOT (is_admin OR is_coach)),
  CONSTRAINT users_role_present_chk CHECK (is_admin OR is_coach OR is_athlete OR status IN ('erasing','erased')),
  CONSTRAINT users_athlete_birth_chk CHECK (NOT is_athlete OR birth_date IS NOT NULL OR status IN ('erasing','erased'))
);
CREATE INDEX users_tenant_status_idx ON users (tenant_id, status);
CREATE INDEX users_coach_idx ON users (tenant_id, is_coach) WHERE status = 'active';
CREATE TRIGGER users_set_updated_at BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE FUNCTION users_adult_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.birth_date IS NOT NULL
     AND (NEW.birth_date + interval '18 years')::date > (now() AT TIME ZONE 'America/Sao_Paulo')::date THEN
    RAISE EXCEPTION 'AGE_UNDER_18' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER users_adult_check_trg BEFORE INSERT OR UPDATE OF birth_date ON users
  FOR EACH ROW EXECUTE FUNCTION users_adult_check();
SELECT evo_enable_tenant_rls('users', 'crud');
REVOKE DELETE ON users FROM app;

CREATE TABLE consent_texts (
  kind text NOT NULL,
  version smallint NOT NULL,
  body_pt text NOT NULL,
  body_sha256 bytea NOT NULL,
  published_at timestamptz(3) NOT NULL DEFAULT now(),
  PRIMARY KEY (kind, version),
  CONSTRAINT consent_texts_kind_chk CHECK (kind IN
    ('health','meal_ai','album','album_coach','bodyfat','health_diary','terms','privacy'))
);
REVOKE ALL ON consent_texts FROM PUBLIC;
GRANT SELECT ON consent_texts TO app, evo_ops;

CREATE TABLE sessions (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES teams(id),
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  user_id uuid NOT NULL,
  token_hash bytea NOT NULL,
  client text NOT NULL,
  device_id uuid NULL,
  device_label varchar(80) NULL,
  user_agent varchar(200) NULL,
  last_used_at timestamptz(3) NOT NULL DEFAULT now(),
  expires_at timestamptz(3) NOT NULL,
  revoked_at timestamptz(3) NULL,
  revoked_reason text NULL,
  CONSTRAINT sessions_tenant_id_id_uq UNIQUE (tenant_id, id),
  CONSTRAINT sessions_token_hash_uq UNIQUE (token_hash),
  CONSTRAINT sessions_client_chk CHECK (client IN ('web','mobile')),
  CONSTRAINT sessions_user_fk FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id)
);
CREATE INDEX sessions_user_open_idx ON sessions (tenant_id, user_id) WHERE revoked_at IS NULL;
SELECT evo_enable_tenant_rls('sessions', 'crud');

CREATE TABLE terms_acceptances (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES teams(id),
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  user_id uuid NOT NULL,
  doc_kind text NOT NULL,
  version smallint NOT NULL,
  accepted_at timestamptz(3) NOT NULL DEFAULT now(),
  CONSTRAINT terms_acceptances_tenant_id_id_uq UNIQUE (tenant_id, id),
  CONSTRAINT terms_acceptances_uq UNIQUE (user_id, doc_kind, version),
  CONSTRAINT terms_acceptances_kind_chk CHECK (doc_kind IN ('terms','privacy')),
  CONSTRAINT terms_acceptances_user_fk FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id),
  CONSTRAINT terms_acceptances_text_fk FOREIGN KEY (doc_kind, version) REFERENCES consent_texts (kind, version)
);
SELECT evo_enable_tenant_rls('terms_acceptances', 'append');

CREATE TABLE login_throttle (
  email_hmac bytea PRIMARY KEY,
  failures smallint NOT NULL DEFAULT 0,
  locked_until timestamptz(3) NULL,
  updated_at timestamptz(3) NOT NULL DEFAULT now()
);
REVOKE ALL ON login_throttle FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON login_throttle TO app;
GRANT SELECT, DELETE ON login_throttle TO evo_ops;   -- só o comando throttle:purge (limpeza periódica, B5)
CREATE INDEX login_throttle_updated_idx ON login_throttle (updated_at);

-- evo:rls-exempt audit_log politica propria de acrescimo (mista: equipe para app, tenant nulo para evo_ops)
CREATE TABLE audit_log (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NULL REFERENCES teams(id),
  occurred_at timestamptz(3) NOT NULL DEFAULT now(),
  actor_kind text NOT NULL,
  actor_user_id uuid NULL,
  actor_roles text NULL,
  action text NOT NULL,
  object_type text NULL,
  object_id uuid NULL,
  subject_user_id uuid NULL,
  request_id text NULL,
  meta jsonb NOT NULL DEFAULT '{}',
  CONSTRAINT audit_log_actor_kind_chk CHECK (actor_kind IN ('user','system','operator')),
  CONSTRAINT audit_log_meta_size_chk CHECK (pg_column_size(meta) <= 2048)
);
CREATE INDEX audit_log_tenant_time_idx ON audit_log (tenant_id, occurred_at DESC);
CREATE INDEX audit_log_actor_idx ON audit_log (tenant_id, actor_user_id, occurred_at DESC);
CREATE INDEX audit_log_action_idx ON audit_log (tenant_id, action, occurred_at DESC);
CREATE INDEX audit_log_access_idx ON audit_log (tenant_id, subject_user_id, occurred_at DESC)
  WHERE action LIKE 'access.%';

CREATE FUNCTION audit_log_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_user = 'evo_migrator'
     AND OLD.occurred_at < now() - interval '5 years' THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'audit_log é só de acréscimo' USING ERRCODE = 'insufficient_privilege';
END $$;
CREATE TRIGGER audit_log_no_change BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_log_guard();
CREATE TRIGGER audit_log_no_truncate BEFORE TRUNCATE ON audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION audit_log_guard();
ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_log FORCE ROW LEVEL SECURITY;
CREATE POLICY audit_log_app ON audit_log FOR ALL TO app
  USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
CREATE POLICY audit_log_ops ON audit_log FOR INSERT TO evo_ops WITH CHECK (tenant_id IS NULL);
REVOKE ALL ON audit_log FROM PUBLIC, app, evo_ops;
GRANT SELECT, INSERT ON audit_log TO app;
GRANT INSERT ON audit_log TO evo_ops;

-- Funções de porta (D-6.1): únicas leituras fora do contexto de equipe.
CREATE FUNCTION gate_user_by_email(p_email text)
RETURNS TABLE (user_id uuid, tenant_id uuid, password_hash text, status text)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$ SELECT u.id, u.tenant_id, u.password_hash, u.status FROM users u WHERE u.email = lower(p_email) $$;
CREATE FUNCTION gate_active_tenants() RETURNS SETOF uuid
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$ SELECT t.id FROM teams t WHERE t.status = 'active' $$;
REVOKE ALL ON FUNCTION gate_user_by_email(text), gate_active_tenants() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION gate_user_by_email(text), gate_active_tenants() TO app;

-- Textos vigentes dos termos (versão 1). O mesmo texto está em prisma/seed/consent-texts.v1.json.
INSERT INTO consent_texts (kind, version, body_pt, body_sha256) VALUES
 ('terms', 1, 'Termos de uso do Evo-Training, versão 1. Você usa o aplicativo para ver o treino que o seu treinador aprovou, registrar o que fez e acompanhar a sua evolução. Você tem 18 anos ou mais. Você mantém a sua senha em segredo e responde pelo que registra com a sua conta. O treino complementa o acompanhamento médico e não o substitui. Este texto aguarda revisão jurídica antes de qualquer uso em produção.', sha256(convert_to('Termos de uso do Evo-Training, versão 1. Você usa o aplicativo para ver o treino que o seu treinador aprovou, registrar o que fez e acompanhar a sua evolução. Você tem 18 anos ou mais. Você mantém a sua senha em segredo e responde pelo que registra com a sua conta. O treino complementa o acompanhamento médico e não o substitui. Este texto aguarda revisão jurídica antes de qualquer uso em produção.', 'UTF8'))),
 ('privacy', 1, 'Aviso de privacidade do Evo-Training, versão 1. O sistema guarda o seu nome, e-mail, data de nascimento, ficha de treino e registros de treino para que a sua equipe possa acompanhar você. Dado de saúde, refeição, medida e foto só são guardados com autorização própria, que você pode recusar ou revogar a qualquer momento sem perder o treino. Você pode exportar e apagar os seus dados. Este texto aguarda revisão jurídica antes de qualquer uso em produção.', sha256(convert_to('Aviso de privacidade do Evo-Training, versão 1. O sistema guarda o seu nome, e-mail, data de nascimento, ficha de treino e registros de treino para que a sua equipe possa acompanhar você. Dado de saúde, refeição, medida e foto só são guardados com autorização própria, que você pode recusar ou revogar a qualquer momento sem perder o treino. Você pode exportar e apagar os seus dados. Este texto aguarda revisão jurídica antes de qualquer uso em produção.', 'UTF8')));
