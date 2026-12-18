-- Prazos de guarda aprovados pelo dono em 18/12/2026. O trabalho diário `ops.retention` aplica os prazos; esta migração dá a ele o que falta.
-- 1. Conta parada: `users.last_active_at` (último login ou último uso da API autenticada) e `users.inactivity_notice_at` (data do aviso por e-mail).
-- 2. Registro de acesso (Marco Civil, art. 15): `access_ip_log` guarda o IP, o usuário e a hora de cada acesso por 6 meses.
-- 3. Auditoria: o gatilho passa a deixar o evo_migrator apagar linha com mais de 6 meses (antes, 5 anos).
-- 4. Prova de aceite (`consents` e `terms_acceptances`): o evo_migrator apaga só a linha de conta apagada há mais de 5 anos.
-- 5. Funções de porta da limpeza: o papel app as chama na equipe do contexto. Cada uma corta no mais antigo dos dois prazos (o pedido e o
--    mínimo legal), então um valor errado no código nunca apaga antes do mínimo.

-- 1. Atividade da conta. A coluna recebe o maior valor que já existe (criação, login, uso da sessão); conta apagada fica com nulo.
-- O preenchimento não passa pelo gatilho de `updated_at`: a migração não muda nenhuma coluna que já existia.
ALTER TABLE users ADD COLUMN last_active_at timestamptz(3) NULL DEFAULT now();
ALTER TABLE users ADD COLUMN inactivity_notice_at timestamptz(3) NULL;
ALTER TABLE users DISABLE TRIGGER users_set_updated_at;
UPDATE users u SET last_active_at = CASE WHEN u.status IN ('active', 'disabled') THEN GREATEST(u.created_at, u.last_login_at,
  (SELECT max(s.last_used_at) FROM sessions s WHERE s.tenant_id = u.tenant_id AND s.user_id = u.id)) END;
ALTER TABLE users ENABLE TRIGGER users_set_updated_at;
CREATE INDEX users_activity_idx ON users (tenant_id, last_active_at);

-- 2. Registro de acesso. Sem rota de leitura: só o operador consulta, para atender ordem judicial (Marco Civil, art. 15).
CREATE TABLE access_ip_log (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL,
  occurred_at timestamptz(3) NOT NULL DEFAULT now(),
  user_id uuid NOT NULL,
  ip inet NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id)
);
CREATE INDEX access_ip_log_time_idx ON access_ip_log (tenant_id, occurred_at);
SELECT evo_enable_tenant_rls('access_ip_log', 'append');

CREATE FUNCTION access_ip_log_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_user = 'evo_migrator'
     AND OLD.occurred_at < now() - interval '6 months' THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'access_ip_log é só de acréscimo' USING ERRCODE = 'insufficient_privilege';
END $$;
DROP TRIGGER access_ip_log_no_change ON access_ip_log;
CREATE TRIGGER access_ip_log_no_change BEFORE UPDATE OR DELETE ON access_ip_log
  FOR EACH ROW EXECUTE FUNCTION access_ip_log_guard();

-- 3. Auditoria: 6 meses.
CREATE OR REPLACE FUNCTION audit_log_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_user = 'evo_migrator'
     AND OLD.occurred_at < now() - interval '6 months' THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'audit_log é só de acréscimo' USING ERRCODE = 'insufficient_privilege';
END $$;

-- 4. Prova de aceite. TG_ARGV[0] é a coluna do usuário (`athlete_id` em consents, `user_id` em terms_acceptances).
CREATE FUNCTION proof_retention_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  uid uuid;
BEGIN
  IF TG_OP = 'DELETE' AND current_user = 'evo_migrator' THEN
    uid := (to_jsonb(OLD) ->> TG_ARGV[0])::uuid;
    IF EXISTS (SELECT 1 FROM users u WHERE u.tenant_id = OLD.tenant_id AND u.id = uid AND u.status = 'erased')
       AND EXISTS (SELECT 1 FROM deletion_requests d WHERE d.tenant_id = OLD.tenant_id AND d.user_id = uid AND d.status = 'done'
                   AND d.completed_at < now() - interval '5 years') THEN
      RETURN OLD;
    END IF;
  END IF;
  RAISE EXCEPTION '% é só de acréscimo', TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
END $$;
DROP TRIGGER consents_no_change ON consents;
CREATE TRIGGER consents_no_change BEFORE UPDATE OR DELETE ON consents
  FOR EACH ROW EXECUTE FUNCTION proof_retention_guard('athlete_id');
DROP TRIGGER terms_acceptances_no_change ON terms_acceptances;
CREATE TRIGGER terms_acceptances_no_change BEFORE UPDATE OR DELETE ON terms_acceptances
  FOR EACH ROW EXECUTE FUNCTION proof_retention_guard('user_id');

-- 5. Funções de porta. Sem equipe no contexto, recusam (exceto a da auditoria do operador, que só vê `tenant_id` nulo).
CREATE FUNCTION gate_retention_access(p_before timestamptz, p_limit integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  t uuid := app_tenant_id();
  n integer;
BEGIN
  IF t IS NULL THEN RAISE EXCEPTION 'sem equipe no contexto' USING ERRCODE = 'insufficient_privilege'; END IF;
  DELETE FROM access_ip_log WHERE id IN (
    SELECT id FROM access_ip_log WHERE tenant_id = t AND occurred_at < LEAST(p_before, now() - interval '6 months')
    ORDER BY occurred_at LIMIT p_limit);
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

CREATE FUNCTION gate_retention_audit(p_before timestamptz, p_limit integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  t uuid := app_tenant_id();
  n integer;
BEGIN
  IF t IS NULL THEN RAISE EXCEPTION 'sem equipe no contexto' USING ERRCODE = 'insufficient_privilege'; END IF;
  DELETE FROM audit_log WHERE id IN (
    SELECT id FROM audit_log WHERE tenant_id = t AND occurred_at < LEAST(p_before, now() - interval '6 months')
    ORDER BY occurred_at LIMIT p_limit);
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

CREATE FUNCTION gate_retention_audit_operator(p_before timestamptz, p_limit integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  n integer;
BEGIN
  DELETE FROM audit_log WHERE id IN (
    SELECT id FROM audit_log WHERE tenant_id IS NULL AND occurred_at < LEAST(p_before, now() - interval '6 months')
    ORDER BY occurred_at LIMIT p_limit);
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

-- Conta apagada há mais de 5 anos: saem os aceites, o pedido de apagamento e, se nenhuma outra linha ainda o cita, o marcador em `users`.
CREATE FUNCTION gate_retention_proofs(p_before timestamptz, p_limit integer)
RETURNS TABLE (accounts integer, markers integer, consents integer, terms integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  t uuid := app_tenant_id();
  cut timestamptz := LEAST(p_before, now() - interval '5 years');
  r record;
  k integer;
  na integer := 0;
  nm integer := 0;
  nc integer := 0;
  nt integer := 0;
BEGIN
  IF t IS NULL THEN RAISE EXCEPTION 'sem equipe no contexto' USING ERRCODE = 'insufficient_privilege'; END IF;
  FOR r IN
    SELECT u.id FROM users u
    WHERE u.tenant_id = t AND u.status = 'erased'
      AND EXISTS (SELECT 1 FROM deletion_requests d WHERE d.tenant_id = t AND d.user_id = u.id AND d.status = 'done' AND d.completed_at < cut)
    ORDER BY u.id LIMIT p_limit
  LOOP
    DELETE FROM consents WHERE tenant_id = t AND athlete_id = r.id;
    GET DIAGNOSTICS k = ROW_COUNT; nc := nc + k;
    DELETE FROM terms_acceptances WHERE tenant_id = t AND user_id = r.id;
    GET DIAGNOSTICS k = ROW_COUNT; nt := nt + k;
    DELETE FROM deletion_requests WHERE tenant_id = t AND user_id = r.id;
    na := na + 1;
    BEGIN
      DELETE FROM users WHERE tenant_id = t AND id = r.id;
      nm := nm + 1;
    EXCEPTION WHEN foreign_key_violation THEN
      NULL; -- outra linha ainda cita o marcador: ele fica, sem nome, e-mail, senha nem datas de acesso
    END;
  END LOOP;
  RETURN QUERY SELECT na, nm, nc, nt;
END $$;

REVOKE ALL ON FUNCTION gate_retention_access(timestamptz, integer), gate_retention_audit(timestamptz, integer),
  gate_retention_audit_operator(timestamptz, integer), gate_retention_proofs(timestamptz, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION gate_retention_access(timestamptz, integer), gate_retention_audit(timestamptz, integer),
  gate_retention_audit_operator(timestamptz, integer), gate_retention_proofs(timestamptz, integer) TO app;
REVOKE ALL ON FUNCTION access_ip_log_guard(), proof_retention_guard() FROM PUBLIC;
