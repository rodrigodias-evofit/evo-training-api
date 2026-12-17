-- evo:rls-exempt things tabela-global-com-coluna-legada
CREATE TABLE "things" (
  "id" uuid PRIMARY KEY,
  "tenant_id" uuid NOT NULL
);
