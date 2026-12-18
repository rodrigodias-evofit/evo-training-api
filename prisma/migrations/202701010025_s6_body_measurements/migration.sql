-- HIST-ET-025: medidas corporais do aluno (peso e circunferências). Medida é dado de saúde (L-3).
-- O id vem do aparelho pela operação `measurement` da sincronização. Apagar remove a linha (sem lápide): a linha inteira é dado de saúde
-- e `weight_kg` não aceita nulo. A coluna `deleted_at` da convenção [cli] fica sem uso.
-- As faixas repetem as do DTO (segunda barreira): peso de 20 a 400 kg e circunferência de 10 a 300 cm.
CREATE TABLE body_measurements (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  client_rev int NOT NULL DEFAULT 1,
  deleted_at timestamptz(3),
  received_at timestamptz(3) NOT NULL DEFAULT now(),
  athlete_id uuid NOT NULL,
  measured_on date NOT NULL,
  weight_kg numeric(5,1) NOT NULL CHECK (weight_kg BETWEEN 20 AND 400),
  waist_cm numeric(4,1) CHECK (waist_cm BETWEEN 10 AND 300),
  hip_cm numeric(4,1) CHECK (hip_cm BETWEEN 10 AND 300),
  chest_cm numeric(4,1) CHECK (chest_cm BETWEEN 10 AND 300),
  arm_cm numeric(4,1) CHECK (arm_cm BETWEEN 10 AND 300),
  thigh_cm numeric(4,1) CHECK (thigh_cm BETWEEN 10 AND 300),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, athlete_id) REFERENCES users (tenant_id, id)
);
CREATE INDEX body_measurements_athlete_date ON body_measurements (athlete_id, measured_on DESC);

SELECT evo_enable_tenant_rls('body_measurements', 'crud');
