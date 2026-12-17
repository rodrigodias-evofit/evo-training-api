CREATE TABLE "things" (
  "id" uuid PRIMARY KEY,
  "tenant_id" uuid NOT NULL
);
SELECT evo_enable_tenant_rls('things', 'crud');
