-- HIST-ET-015: remove os quatro gatilhos e as três funções. Não destrói dado.
DROP TRIGGER IF EXISTS week_versions_immutable ON week_versions;
DROP TRIGGER IF EXISTS week_items_immutable ON week_items;
DROP TRIGGER IF EXISTS week_blocks_immutable ON week_blocks;
DROP TRIGGER IF EXISTS week_days_immutable ON week_days;
DROP FUNCTION IF EXISTS week_version_guard();
DROP FUNCTION IF EXISTS week_tree_guard();
DROP FUNCTION IF EXISTS week_tree_parent_state(text, uuid);
