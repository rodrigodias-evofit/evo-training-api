-- evo:destroys-data
-- HIST-ET-017: apaga as referências aos PDFs já gerados. O arquivo em disco ou no bucket não é removido por este script.
DROP TABLE IF EXISTS pdf_artifacts;
