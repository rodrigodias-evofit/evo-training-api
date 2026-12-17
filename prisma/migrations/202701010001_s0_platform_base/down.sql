DROP FUNCTION IF EXISTS evo_enable_tenant_rls(regclass, text, text);
DROP FUNCTION IF EXISTS evo_append_only_guard();
DROP FUNCTION IF EXISTS set_updated_at();
DROP FUNCTION IF EXISTS app_tenant_id();
-- Os papéis não são removidos: pertencem à operação, não à migração.
