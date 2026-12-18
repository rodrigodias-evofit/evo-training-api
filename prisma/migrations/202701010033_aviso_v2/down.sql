-- Retira os textos da versão 2. Se alguém já aceitou um texto da versão 2, a chave estrangeira de consents ou de terms_acceptances
-- recusa o DELETE e a volta para inteira: nenhum aceite é apagado. Nenhum outro dado muda.
DELETE FROM consent_texts WHERE version = 2 AND kind IN ('privacy','health','health_diary','meal_ai','album','album_coach','bodyfat');
