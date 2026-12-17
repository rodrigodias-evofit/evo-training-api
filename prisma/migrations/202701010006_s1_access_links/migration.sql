CREATE TABLE athlete_links (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES teams(id),
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  athlete_id uuid NOT NULL,
  coach_id uuid NOT NULL,
  ended_at timestamptz(3) NULL,
  created_by uuid NOT NULL,
  CONSTRAINT athlete_links_tenant_id_id_uq UNIQUE (tenant_id, id),
  CONSTRAINT athlete_links_distinct_chk CHECK (athlete_id <> coach_id),
  CONSTRAINT athlete_links_athlete_fk FOREIGN KEY (tenant_id, athlete_id) REFERENCES users (tenant_id, id),
  CONSTRAINT athlete_links_coach_fk FOREIGN KEY (tenant_id, coach_id) REFERENCES users (tenant_id, id),
  CONSTRAINT athlete_links_created_by_fk FOREIGN KEY (tenant_id, created_by) REFERENCES users (tenant_id, id)
);
CREATE UNIQUE INDEX athlete_links_one_active_uq ON athlete_links (athlete_id) WHERE ended_at IS NULL;
CREATE INDEX athlete_links_coach_idx ON athlete_links (coach_id) WHERE ended_at IS NULL;
SELECT evo_enable_tenant_rls('athlete_links', 'crud');
REVOKE DELETE ON athlete_links FROM app;
