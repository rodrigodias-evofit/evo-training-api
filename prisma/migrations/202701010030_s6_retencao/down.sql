-- evo:destroys-data
-- Desfaz a migração de retenção. O registro de acesso (IP) e as datas de atividade e de aviso somem.
-- Linhas de auditoria e aceites já apagados pelo trabalho diário não voltam.
DROP FUNCTION gate_retention_proofs(timestamptz, integer);
DROP FUNCTION gate_retention_audit_operator(timestamptz, integer);
DROP FUNCTION gate_retention_audit(timestamptz, integer);
DROP FUNCTION gate_retention_access(timestamptz, integer);
DROP TRIGGER terms_acceptances_no_change ON terms_acceptances;
CREATE TRIGGER terms_acceptances_no_change BEFORE UPDATE OR DELETE ON terms_acceptances
  FOR EACH ROW EXECUTE FUNCTION evo_append_only_guard();
DROP TRIGGER consents_no_change ON consents;
CREATE TRIGGER consents_no_change BEFORE UPDATE OR DELETE ON consents
  FOR EACH ROW EXECUTE FUNCTION evo_append_only_guard();
DROP FUNCTION proof_retention_guard();
CREATE OR REPLACE FUNCTION audit_log_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_user = 'evo_migrator'
     AND OLD.occurred_at < now() - interval '5 years' THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'audit_log é só de acréscimo' USING ERRCODE = 'insufficient_privilege';
END $$;
DROP TABLE access_ip_log;
DROP FUNCTION access_ip_log_guard();
DROP INDEX users_activity_idx;
ALTER TABLE users DROP COLUMN inactivity_notice_at;
ALTER TABLE users DROP COLUMN last_active_at;
