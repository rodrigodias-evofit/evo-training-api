-- evo:destroys-data
-- Apaga os pedidos de exportação e de apagamento (HIST-ET-027). Apagamentos já concluídos não voltam: veja scripts/reapply-erasures.mjs (HIST-ET-028).
-- Os arquivos em <equipe>/exports/ ficam órfãos; o roteiro do RELEASES.md os remove.
REVOKE DELETE ON athlete_links FROM app;
DROP TABLE deletion_requests;
DROP TABLE export_requests;
