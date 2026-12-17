-- HIST-ET-017: registro dos PDFs gerados (semana agora; a HIST-ET-022 acrescenta o WOD). O arquivo fica no ObjectStore; aqui só a referência e o estado.
CREATE TABLE pdf_artifacts (
  id uuid NOT NULL DEFAULT uuidv7(),
  tenant_id uuid NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  updated_at timestamptz(3) NOT NULL DEFAULT now(),
  kind text NOT NULL,
  week_version_id uuid NULL,
  status text NOT NULL,
  attempt smallint NOT NULL DEFAULT 0,
  storage_key text NULL,
  file_name varchar(120) NULL,
  sha256 bytea NULL,
  bytes integer NULL,
  pages smallint NULL,
  qa jsonb NULL,
  failure_code text NULL,
  generated_at timestamptz(3) NULL,
  CONSTRAINT pdf_artifacts_pkey PRIMARY KEY (id),
  CONSTRAINT pdf_artifacts_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT pdf_artifacts_kind_check CHECK (kind IN ('week','wod')),
  CONSTRAINT pdf_artifacts_status_check CHECK (status IN ('pending','rendering','ready','qa_failed','failed')),
  CONSTRAINT pdf_artifacts_target_check CHECK (week_version_id IS NOT NULL),
  CONSTRAINT pdf_artifacts_version_fkey FOREIGN KEY (tenant_id, week_version_id) REFERENCES week_versions (tenant_id, id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX pdf_artifacts_version_created_idx ON pdf_artifacts (week_version_id, created_at DESC);
CREATE TRIGGER pdf_artifacts_set_updated_at BEFORE UPDATE ON pdf_artifacts FOR EACH ROW EXECUTE FUNCTION set_updated_at();
SELECT evo_enable_tenant_rls('pdf_artifacts', 'crud');
