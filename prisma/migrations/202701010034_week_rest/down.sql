-- evo:destroys-data
-- Apaga o descanso prescrito por exercício. Antes de descer, guarde a cópia do banco (docs/rollback.md).
ALTER TABLE week_items DROP COLUMN rest_sec;
