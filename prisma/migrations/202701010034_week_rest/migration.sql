-- A duração da execução e o intervalo entre séries são independentes.
ALTER TABLE week_items ADD COLUMN rest_sec integer
  CONSTRAINT week_items_rest_sec_check CHECK (rest_sec BETWEEN 1 AND 3600);
