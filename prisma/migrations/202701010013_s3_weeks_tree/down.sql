-- evo:destroys-data
DROP TRIGGER IF EXISTS week_items_exercise_guard ON week_items;
DROP TABLE IF EXISTS week_items, week_blocks, week_days, week_versions, weeks CASCADE;
DROP FUNCTION IF EXISTS week_items_exercise_guard();
