-- Texto livre de saúde cifrado na aplicação, fase 2 de 2 (contrair): apaga as colunas de texto puro.
-- Trava: se alguma linha ainda tem texto puro sem a versão cifrada, a migração para antes de apagar qualquer coisa.
-- Banco vazio passa direto. Banco com dado: rode antes `npm run cli -- health:encrypt-backfill` (docs/rollback.md, seção 11).
DO $$
DECLARE
  pending bigint;
BEGIN
  SELECT (SELECT count(*) FROM injuries WHERE note IS NOT NULL AND note_enc IS NULL)
       + (SELECT count(*) FROM pain_alerts WHERE note IS NOT NULL AND note_enc IS NULL)
       + (SELECT count(*) FROM workout_sessions WHERE note IS NOT NULL AND note_enc IS NULL)
       + (SELECT count(*) FROM meals WHERE deleted_at IS NULL AND description IS NOT NULL AND description_enc IS NULL)
       + (SELECT count(*) FROM meal_analyses WHERE foods IS NOT NULL AND foods_enc IS NULL)
    INTO pending;
  IF pending > 0 THEN
    RAISE EXCEPTION 'HEALTH_TEXT_NOT_ENCRYPTED: % linhas com texto de saúde sem cifra. Rode npm run cli -- health:encrypt-backfill e aplique esta migração de novo.', pending;
  END IF;
END $$;
ALTER TABLE injuries DROP COLUMN note;
ALTER TABLE pain_alerts DROP COLUMN note;
ALTER TABLE workout_sessions DROP COLUMN note;
ALTER TABLE meals DROP COLUMN description;
ALTER TABLE meal_analyses DROP COLUMN foods;
