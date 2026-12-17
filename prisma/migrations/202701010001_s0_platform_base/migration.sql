-- Confere os papéis. Eles nascem em docker/initdb/00-roles.sql (desenvolvimento) ou no roteiro de operação (produção).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app') THEN
    RAISE EXCEPTION 'papel app não existe: aplique docker/initdb/00-roles.sql';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'evo_ops') THEN
    RAISE EXCEPTION 'papel evo_ops não existe';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app' AND (rolsuper OR rolbypassrls)) THEN
    RAISE EXCEPTION 'o papel app não pode ser superusuário nem ter BYPASSRLS';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND rolbypassrls) THEN
    RAISE EXCEPTION 'a migração deve rodar como evo_migrator (BYPASSRLS)';
  END IF;
END $$;

CREATE FUNCTION app_tenant_id() RETURNS uuid LANGUAGE sql STABLE
AS $$ SELECT NULLIF(current_setting('app.tenant_id', true), '')::uuid $$;

CREATE FUNCTION set_updated_at() RETURNS trigger LANGUAGE plpgsql
AS $$ BEGIN NEW.updated_at = now(); RETURN NEW; END $$;

CREATE FUNCTION evo_append_only_guard() RETURNS trigger LANGUAGE plpgsql
AS $$ BEGIN
  RAISE EXCEPTION '% é só de acréscimo', TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
END $$;

-- mode: 'crud' (SELECT, INSERT, UPDATE, DELETE), 'append' (SELECT, INSERT + gatilho), 'read' (SELECT)
CREATE FUNCTION evo_enable_tenant_rls(tbl regclass, mode text, tenant_col text DEFAULT 'tenant_id')
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  t    text := tbl::text;
  bare text := regexp_replace(t, '^.*\.', '');
  pol  text := bare || '_tenant_isolation';
BEGIN
  IF mode NOT IN ('crud', 'append', 'read') THEN
    RAISE EXCEPTION 'mode inválido: %', mode;
  END IF;
  EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', t);
  EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', t);
  EXECUTE format('DROP POLICY IF EXISTS %I ON %s', pol, t);
  EXECUTE format(
    'CREATE POLICY %I ON %s FOR ALL USING (%I = app_tenant_id()) WITH CHECK (%I = app_tenant_id())',
    pol, t, tenant_col, tenant_col);
  EXECUTE format('REVOKE ALL ON %s FROM PUBLIC', t);
  EXECUTE format('REVOKE ALL ON %s FROM app', t);
  IF mode = 'crud' THEN
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %s TO app', t);
  ELSIF mode = 'append' THEN
    EXECUTE format('GRANT SELECT, INSERT ON %s TO app', t);
    EXECUTE format('CREATE OR REPLACE TRIGGER %I BEFORE UPDATE OR DELETE ON %s FOR EACH ROW EXECUTE FUNCTION evo_append_only_guard()', bare || '_no_change', t);
    EXECUTE format('CREATE OR REPLACE TRIGGER %I BEFORE TRUNCATE ON %s FOR EACH STATEMENT EXECUTE FUNCTION evo_append_only_guard()', bare || '_no_truncate', t);
  ELSE
    EXECUTE format('GRANT SELECT ON %s TO app', t);
  END IF;
END $$;

REVOKE ALL ON FUNCTION app_tenant_id() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_tenant_id() TO app, evo_ops;
REVOKE ALL ON FUNCTION evo_enable_tenant_rls(regclass, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION set_updated_at() FROM PUBLIC;
REVOKE ALL ON FUNCTION evo_append_only_guard() FROM PUBLIC;
