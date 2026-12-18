-- Devolve as colunas de texto puro, vazias. O texto continua nas colunas cifradas.
-- Para voltar o texto a elas, rode `npm run cli -- health:decrypt-rollback --confirm` com o código desta versão (docs/rollback.md, seção 11).
ALTER TABLE injuries ADD COLUMN note varchar(300) NULL;
ALTER TABLE pain_alerts ADD COLUMN note varchar(300) NULL;
ALTER TABLE workout_sessions ADD COLUMN note varchar(500) NULL;
ALTER TABLE meals ADD COLUMN description varchar(500) NULL;
ALTER TABLE meal_analyses ADD COLUMN foods jsonb NULL;
