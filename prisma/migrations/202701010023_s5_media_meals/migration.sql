-- HIST-ET-023: foto cifrada (refeição e, depois da HIST-ET-026, álbum) e refeição do aluno. As duas são dado de saúde (L-3).
-- A foto nasce `pending`, vira `active` só depois de gravada no armazenamento e passa por `deleting` antes de sumir (L-47).
-- O arquivo guardado é só o texto cifrado; o nonce, a chave do arquivo embrulhada e a versão da chave mestra ficam aqui.
CREATE TABLE photos (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  athlete_id uuid NOT NULL,
  purpose text NOT NULL CHECK (purpose IN ('meal','album')),
  angle text CHECK (angle IN ('front','side','back')),
  taken_on date,
  storage_key text NOT NULL UNIQUE,
  mime text NOT NULL DEFAULT 'image/jpeg',
  bytes int NOT NULL,
  width smallint NOT NULL,
  height smallint NOT NULL,
  sha256 bytea NOT NULL,
  dek_wrapped bytea NOT NULL,
  nonce bytea NOT NULL,
  key_version smallint NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','deleting')),
  deleted_at timestamptz(3),
  UNIQUE (tenant_id, id),
  CHECK (purpose <> 'album' OR (angle IS NOT NULL AND taken_on IS NOT NULL)),
  FOREIGN KEY (tenant_id, athlete_id) REFERENCES users (tenant_id, id)
);
CREATE INDEX photos_athlete_purpose ON photos (athlete_id, purpose, taken_on DESC);
CREATE INDEX photos_deleting ON photos (status) WHERE status = 'deleting';
CREATE INDEX photos_pending ON photos (created_at) WHERE status = 'pending';

-- O id vem do aparelho (operação `meal` da sincronização); o DEFAULT só serve a inserções do servidor.
CREATE TABLE meals (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  client_rev int NOT NULL DEFAULT 1,
  deleted_at timestamptz(3),
  received_at timestamptz(3) NOT NULL DEFAULT now(),
  athlete_id uuid NOT NULL,
  eaten_at timestamptz(3) NOT NULL,
  kind text NOT NULL CHECK (kind IN ('breakfast','lunch','dinner','snack','other')),
  description varchar(500) NOT NULL,
  kcal int,
  protein_g numeric(5,1),
  carbs_g numeric(5,1),
  fat_g numeric(5,1),
  confirmed boolean NOT NULL DEFAULT true,
  source text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','ai')),
  photo_id uuid,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, athlete_id) REFERENCES users (tenant_id, id),
  FOREIGN KEY (tenant_id, photo_id) REFERENCES photos (tenant_id, id)
);
CREATE INDEX meals_athlete_eaten ON meals (athlete_id, eaten_at DESC);

SELECT evo_enable_tenant_rls('photos', 'crud');
SELECT evo_enable_tenant_rls('meals', 'crud');
