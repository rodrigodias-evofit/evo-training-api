-- Texto livre de saúde cifrado na aplicação, fase 1 de 2 (expandir). Aprovado pelo dono em 18/12/2026 ("cifrar antes da produção").
-- AES-256-GCM com chave por versão, derivada do anel PHOTO_MASTER_KEY. O valor guarda formato (1 byte), versão da chave (2), nonce (12),
-- texto cifrado e etiqueta (16): no mínimo 31 bytes. O teto de cada coluna é 31 + 4 bytes por caractere do limite antigo.
-- As colunas de texto puro ficam até a 032. Entre a 031 e a 032 rode `npm run cli -- health:encrypt-backfill` (docs/rollback.md, seção 11).
ALTER TABLE injuries ADD COLUMN note_enc bytea NULL CONSTRAINT injuries_note_enc_len CHECK (octet_length(note_enc) BETWEEN 31 AND 1231);
ALTER TABLE pain_alerts ADD COLUMN note_enc bytea NULL CONSTRAINT pain_alerts_note_enc_len CHECK (octet_length(note_enc) BETWEEN 31 AND 1231);
ALTER TABLE workout_sessions ADD COLUMN note_enc bytea NULL CONSTRAINT workout_sessions_note_enc_len CHECK (octet_length(note_enc) BETWEEN 31 AND 2031);
ALTER TABLE meals ADD COLUMN description_enc bytea NULL CONSTRAINT meals_description_enc_len CHECK (octet_length(description_enc) BETWEEN 31 AND 2031);
ALTER TABLE meal_analyses ADD COLUMN foods_enc bytea NULL CONSTRAINT meal_analyses_foods_enc_len CHECK (octet_length(foods_enc) >= 31);
-- A aplicação nova grava só a coluna cifrada: a descrição em texto puro deixa de ser obrigatória.
ALTER TABLE meals ALTER COLUMN description DROP NOT NULL;
