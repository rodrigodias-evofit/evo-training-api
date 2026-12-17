CREATE TABLE ai_requests (
  id uuid NOT NULL DEFAULT uuidv7(),
  tenant_id uuid NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  kind text NOT NULL,
  requested_by uuid NOT NULL,
  athlete_id uuid NULL,
  status text NOT NULL,
  failure_code text NULL,
  provider text NULL,
  model text NULL,
  attempts smallint NOT NULL DEFAULT 0,
  tokens_in integer NULL,
  tokens_out integer NULL,
  cost_micro bigint NULL,
  cost_estimated boolean NOT NULL DEFAULT false,
  reserved_micro bigint NOT NULL,
  latency_ms integer NULL,
  request_hash bytea NULL,
  period char(7) NOT NULL,
  finished_at timestamptz(3) NULL,
  CONSTRAINT ai_requests_pkey PRIMARY KEY (id),
  CONSTRAINT ai_requests_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT ai_requests_kind_check CHECK (kind IN ('week','meal','bodyfat_demo')),
  CONSTRAINT ai_requests_status_check CHECK (status IN ('queued','running','succeeded','failed')),
  CONSTRAINT ai_requests_reserved_check CHECK (reserved_micro >= 0),
  CONSTRAINT ai_requests_requested_by_fkey FOREIGN KEY (tenant_id, requested_by) REFERENCES users (tenant_id, id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT ai_requests_athlete_id_fkey FOREIGN KEY (tenant_id, athlete_id) REFERENCES users (tenant_id, id) ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX ai_requests_tenant_id_period_kind_idx ON ai_requests (tenant_id, period, kind);
CREATE INDEX ai_requests_requested_by_kind_created_at_idx ON ai_requests (requested_by, kind, created_at DESC);

CREATE TABLE ai_budget_periods (
  tenant_id uuid NOT NULL,
  period char(7) NOT NULL,
  limit_micro bigint NOT NULL,
  reserved_micro bigint NOT NULL DEFAULT 0,
  spent_micro bigint NOT NULL DEFAULT 0,
  CONSTRAINT ai_budget_periods_pkey PRIMARY KEY (tenant_id, period),
  CONSTRAINT ai_budget_periods_nonneg_check CHECK (reserved_micro >= 0 AND spent_micro >= 0 AND limit_micro >= 0)
);
SELECT evo_enable_tenant_rls('ai_requests', 'crud');
SELECT evo_enable_tenant_rls('ai_budget_periods', 'crud');
