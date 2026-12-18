-- evo:destroys-data
-- Apaga as colunas cifradas. Antes, desça a 032 e rode `npm run cli -- health:decrypt-rollback --confirm` com o código desta versão:
-- o comando devolve o texto às colunas de texto puro. Sem esse passo, o texto de saúde gravado depois da 031 se perde (docs/rollback.md, seção 11).
UPDATE meals SET description = '' WHERE description IS NULL;
ALTER TABLE meals ALTER COLUMN description SET NOT NULL;
ALTER TABLE meal_analyses DROP COLUMN foods_enc;
ALTER TABLE meals DROP COLUMN description_enc;
ALTER TABLE workout_sessions DROP COLUMN note_enc;
ALTER TABLE pain_alerts DROP COLUMN note_enc;
ALTER TABLE injuries DROP COLUMN note_enc;
