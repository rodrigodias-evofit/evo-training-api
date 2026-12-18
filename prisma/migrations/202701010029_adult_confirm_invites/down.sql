-- Retira os campos da confirmação de idade dos convites. A auditoria (`invite.create`) continua com o registro de quem confirmou e quando.
ALTER TABLE invites
  DROP CONSTRAINT invites_adult_confirmed_chk,
  DROP CONSTRAINT invites_adult_confirmed_fk,
  DROP COLUMN adult_confirmed_at,
  DROP COLUMN adult_confirmed_by;
