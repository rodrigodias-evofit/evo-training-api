CREATE TABLE invites (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES teams(id),
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  email varchar(254) NOT NULL,
  is_admin boolean NOT NULL DEFAULT false,
  is_coach boolean NOT NULL DEFAULT false,
  is_athlete boolean NOT NULL DEFAULT false,
  coach_id uuid NULL,
  token_hash bytea NOT NULL,
  expires_at timestamptz(3) NOT NULL,
  used_at timestamptz(3) NULL,
  revoked_at timestamptz(3) NULL,
  created_by uuid NULL,                      -- nulo = criado pelo operador (comando team:create)
  CONSTRAINT invites_tenant_id_id_uq UNIQUE (tenant_id, id),
  CONSTRAINT invites_token_hash_uq UNIQUE (token_hash),
  CONSTRAINT invites_email_lower_chk CHECK (email = lower(email)),
  CONSTRAINT invites_roles_chk CHECK ((is_admin OR is_coach OR is_athlete) AND (NOT is_athlete OR NOT (is_admin OR is_coach))),
  CONSTRAINT invites_coach_chk CHECK (coach_id IS NULL OR is_athlete),
  CONSTRAINT invites_coach_fk FOREIGN KEY (tenant_id, coach_id) REFERENCES users (tenant_id, id),
  CONSTRAINT invites_created_by_fk FOREIGN KEY (tenant_id, created_by) REFERENCES users (tenant_id, id)
);
CREATE UNIQUE INDEX invites_open_email_uq ON invites (tenant_id, email) WHERE used_at IS NULL AND revoked_at IS NULL;
SELECT evo_enable_tenant_rls('invites', 'crud');

CREATE TABLE password_resets (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES teams(id),
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  user_id uuid NOT NULL,
  token_hash bytea NOT NULL,
  expires_at timestamptz(3) NOT NULL,
  used_at timestamptz(3) NULL,
  CONSTRAINT password_resets_tenant_id_id_uq UNIQUE (tenant_id, id),
  CONSTRAINT password_resets_token_hash_uq UNIQUE (token_hash),
  CONSTRAINT password_resets_user_fk FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id)
);
CREATE INDEX password_resets_user_idx ON password_resets (user_id, created_at DESC);
SELECT evo_enable_tenant_rls('password_resets', 'crud');

CREATE TABLE idempotency_keys (
  tenant_id uuid NOT NULL REFERENCES teams(id),
  user_id uuid NOT NULL,
  key text NOT NULL,
  request_hash bytea NOT NULL,
  state text NOT NULL,
  response_status smallint NULL,
  response_body jsonb NULL,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  expires_at timestamptz(3) NOT NULL,
  PRIMARY KEY (tenant_id, user_id, key),
  CONSTRAINT idempotency_state_chk CHECK (state IN ('running','done')),
  CONSTRAINT idempotency_user_fk FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id)
);
CREATE INDEX idempotency_expires_idx ON idempotency_keys (expires_at);
SELECT evo_enable_tenant_rls('idempotency_keys', 'crud');
