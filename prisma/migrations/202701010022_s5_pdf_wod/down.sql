-- evo:destroys-data
-- HIST-ET-022: apaga os registros de PDF de WOD (os arquivos ficam no armazenamento) e volta pdf_artifacts à forma da HIST-ET-017.
-- As linhas `kind = 'week'` não mudam.
DELETE FROM pdf_artifacts WHERE kind = 'wod';
DROP INDEX pdf_artifacts_wod;
ALTER TABLE pdf_artifacts DROP CONSTRAINT pdf_artifacts_target_check, DROP CONSTRAINT pdf_artifacts_wod_fkey;
ALTER TABLE pdf_artifacts DROP COLUMN wod_id;
ALTER TABLE pdf_artifacts ADD CONSTRAINT pdf_artifacts_target_check CHECK (week_version_id IS NOT NULL);
