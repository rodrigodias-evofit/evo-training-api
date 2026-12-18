-- O administrador confirma, no convite de aluno, que a pessoa tem 18 anos ou mais (decisão do dono, fix/idade).
-- Grava quem confirmou e quando. O reenvio copia os dois campos do convite antigo. A auditoria (`invite.create`) também registra.
-- Convites antigos ficam com os dois campos nulos.
ALTER TABLE invites
  ADD COLUMN adult_confirmed_by uuid NULL,
  ADD COLUMN adult_confirmed_at timestamptz(3) NULL,
  ADD CONSTRAINT invites_adult_confirmed_fk FOREIGN KEY (tenant_id, adult_confirmed_by) REFERENCES users (tenant_id, id),
  ADD CONSTRAINT invites_adult_confirmed_chk CHECK (
    (adult_confirmed_by IS NULL) = (adult_confirmed_at IS NULL) AND (adult_confirmed_at IS NULL OR is_athlete));
