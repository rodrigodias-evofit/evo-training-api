-- HIST-ET-022: o PDF do WOD entra em pdf_artifacts. Cada artefato aponta para uma semana OU para um WOD, nunca para os dois.
-- A HIST-ET-017 criou `pdf_artifacts_kind_check` (week, wod), que fica, e `pdf_artifacts_target_check` (week_version_id IS NOT NULL),
-- que passa a ser a regra de um alvo só, com o mesmo nome.
ALTER TABLE pdf_artifacts DROP CONSTRAINT pdf_artifacts_target_check;
ALTER TABLE pdf_artifacts ADD COLUMN wod_id uuid NULL;
ALTER TABLE pdf_artifacts
  ADD CONSTRAINT pdf_artifacts_wod_fkey FOREIGN KEY (tenant_id, wod_id) REFERENCES wods (tenant_id, id) ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE pdf_artifacts
  ADD CONSTRAINT pdf_artifacts_target_check CHECK (
    (kind = 'week' AND week_version_id IS NOT NULL AND wod_id IS NULL) OR
    (kind = 'wod' AND wod_id IS NOT NULL AND week_version_id IS NULL));
CREATE INDEX pdf_artifacts_wod ON pdf_artifacts (wod_id, created_at DESC);
