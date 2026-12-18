-- HIST-ET-027: direitos do titular. Pedido de exportação dos dados (arquivo cifrado com envelope, vale 48 horas) e pedido de apagamento da conta.
-- `deletion_requests` fica depois do apagamento (L-8): guarda só ids, estado, datas e `cleanup` (ids e chaves de arquivo a limpar, nunca dado de pessoa).
-- Os índices parciais ficam só no SQL: o Prisma não declara índice parcial.
CREATE TABLE export_requests (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  updated_at timestamptz(3) NOT NULL DEFAULT now(),
  user_id uuid NOT NULL,
  status text NOT NULL CHECK (status IN ('queued','running','ready','failed','expired','deleted')),
  requeues smallint NOT NULL DEFAULT 0,
  storage_key text,
  bytes bigint,
  sha256 bytea,
  dek_wrapped bytea,
  nonce bytea,
  key_version smallint,
  failure_code text,
  expires_at timestamptz(3),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id)
);
CREATE INDEX export_requests_user ON export_requests (user_id, created_at DESC);
CREATE INDEX export_requests_expiry ON export_requests (expires_at) WHERE status = 'ready';
CREATE INDEX export_requests_open ON export_requests (updated_at) WHERE status IN ('queued','running');

CREATE TABLE deletion_requests (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  updated_at timestamptz(3) NOT NULL DEFAULT now(),
  user_id uuid NOT NULL,
  status text NOT NULL CHECK (status IN ('queued','running','done','failed')),
  health_purged_at timestamptz(3),
  completed_at timestamptz(3),
  failure_code text,
  requeues smallint NOT NULL DEFAULT 0,
  cleanup jsonb NOT NULL DEFAULT '{}'::jsonb,          -- L-42: ids e chaves de arquivo a limpar (fotos, PDFs, ids de objeto de trabalhos); só ids, nunca dado de pessoa
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id)
);
CREATE UNIQUE INDEX deletion_requests_one_open ON deletion_requests (user_id) WHERE status IN ('queued','running');
CREATE INDEX deletion_requests_open ON deletion_requests (updated_at) WHERE status IN ('queued','running');

SELECT evo_enable_tenant_rls('export_requests', 'crud');
SELECT evo_enable_tenant_rls('deletion_requests', 'crud');

-- L-64 (N1): a HIST-ET-006 fez `REVOKE DELETE ON athlete_links FROM app`; o apagamento da conta precisa apagar os vínculos do aluno.
-- O papel app mantém DELETE aqui pelo mesmo motivo que mantém em `injuries` (HIST-ET-011): apagar a conta.
GRANT DELETE ON athlete_links TO app;
