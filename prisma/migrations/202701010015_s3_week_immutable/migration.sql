-- HIST-ET-015: a árvore de uma versão publicada ou arquivada não muda, nem por SQL direto (RF-4.17). Só funções e gatilhos: nenhuma tabela nova.
-- week_tree_parent_state e week_tree_guard são SECURITY DEFINER, como os outros gatilhos de guarda: a função auxiliar não depende de EXECUTE para o papel app.

-- Estado da versão dona de uma linha da árvore, a partir de (tabela, chave do pai). Lê sempre o pai que a linha TEM ou TINHA.
CREATE FUNCTION week_tree_parent_state(p_table text, p_parent uuid) RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_state text;
BEGIN
  IF p_parent IS NULL THEN RETURN NULL; END IF;
  IF p_table = 'week_days' THEN
    SELECT v.state INTO v_state FROM week_versions v WHERE v.id = p_parent;                                              -- p_parent = version_id
  ELSIF p_table = 'week_blocks' THEN
    SELECT v.state INTO v_state FROM week_days d JOIN week_versions v ON v.id = d.version_id WHERE d.id = p_parent;      -- p_parent = day_id
  ELSE
    SELECT v.state INTO v_state FROM week_blocks b JOIN week_days d ON d.id = b.day_id JOIN week_versions v ON v.id = d.version_id WHERE b.id = p_parent; -- p_parent = block_id
  END IF;
  RETURN v_state;
END $$;

CREATE FUNCTION week_tree_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_old text; v_new text; v_old_parent uuid; v_new_parent uuid;
BEGIN
  IF TG_TABLE_NAME = 'week_days' THEN
    IF TG_OP <> 'INSERT' THEN v_old_parent := OLD.version_id; END IF;
    IF TG_OP <> 'DELETE' THEN v_new_parent := NEW.version_id; END IF;
  ELSIF TG_TABLE_NAME = 'week_blocks' THEN
    IF TG_OP <> 'INSERT' THEN v_old_parent := OLD.day_id; END IF;
    IF TG_OP <> 'DELETE' THEN v_new_parent := NEW.day_id; END IF;
  ELSE -- week_items
    IF TG_OP <> 'INSERT' THEN v_old_parent := OLD.block_id; END IF;
    IF TG_OP <> 'DELETE' THEN v_new_parent := NEW.block_id; END IF;
  END IF;
  v_old := week_tree_parent_state(TG_TABLE_NAME, v_old_parent); -- pai ANTIGO: tirar uma linha de versão publicada também é recusado
  v_new := week_tree_parent_state(TG_TABLE_NAME, v_new_parent); -- pai NOVO: pôr uma linha em versão publicada também é recusado
  IF v_old IN ('published','archived') OR v_new IN ('published','archived') THEN
    RAISE EXCEPTION 'WEEK_TREE_IMMUTABLE' USING ERRCODE = 'P0001';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;

CREATE TRIGGER week_days_immutable BEFORE INSERT OR UPDATE OR DELETE ON week_days FOR EACH ROW EXECUTE FUNCTION week_tree_guard();
CREATE TRIGGER week_blocks_immutable BEFORE INSERT OR UPDATE OR DELETE ON week_blocks FOR EACH ROW EXECUTE FUNCTION week_tree_guard();
CREATE TRIGGER week_items_immutable BEFORE INSERT OR UPDATE OR DELETE ON week_items FOR EACH ROW EXECUTE FUNCTION week_tree_guard();

-- Versão publicada ou arquivada: só a passagem published -> archived e as colunas livres (updated_at, delivered_at, revision) mudam.
-- Colunas conferidas contra a 0013: week_versions não tem start_date (ela é de weeks). Ficam livres também ai_request_id (a chave
-- estrangeira ON DELETE SET NULL precisa zerá-la) e created_by/tenant_id (chaves compostas com ON UPDATE CASCADE).
CREATE FUNCTION week_version_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.state IN ('published','archived') THEN
    IF NOT (OLD.state = 'published' AND NEW.state = 'archived') AND NEW.state IS DISTINCT FROM OLD.state THEN
      RAISE EXCEPTION 'WEEK_VERSION_IMMUTABLE' USING ERRCODE = 'P0001';
    END IF;
    IF NEW.week_id IS DISTINCT FROM OLD.week_id OR NEW.version_no IS DISTINCT FROM OLD.version_no
       OR NEW.intent IS DISTINCT FROM OLD.intent OR NEW.phase IS DISTINCT FROM OLD.phase
       OR NEW.method_version IS DISTINCT FROM OLD.method_version OR NEW.source IS DISTINCT FROM OLD.source
       OR NEW.started_from IS DISTINCT FROM OLD.started_from
       OR NEW.change_summary IS DISTINCT FROM OLD.change_summary OR NEW.warnings_ack IS DISTINCT FROM OLD.warnings_ack
       OR NEW.approved_by IS DISTINCT FROM OLD.approved_by OR NEW.approved_at IS DISTINCT FROM OLD.approved_at
       OR NEW.published_at IS DISTINCT FROM OLD.published_at
       OR NEW.restriction_confirmed_by IS DISTINCT FROM OLD.restriction_confirmed_by OR NEW.restriction_confirmed_at IS DISTINCT FROM OLD.restriction_confirmed_at
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'WEEK_VERSION_IMMUTABLE' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER week_versions_immutable BEFORE UPDATE ON week_versions FOR EACH ROW EXECUTE FUNCTION week_version_guard();
