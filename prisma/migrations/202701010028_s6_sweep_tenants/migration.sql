-- Correção da auditoria final: a varredura de privacidade precisa ver também a equipe desativada (`suspended`).
-- Sem isso, exportação vencida e apagamento preso dessa equipe nunca andam. `gate_active_tenants()` continua igual para as outras varreduras.
CREATE FUNCTION gate_sweep_tenants() RETURNS TABLE (id uuid, active boolean)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$ SELECT t.id, (t.status = 'active') FROM teams t ORDER BY t.id $$;
REVOKE ALL ON FUNCTION gate_sweep_tenants() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION gate_sweep_tenants() TO app;
