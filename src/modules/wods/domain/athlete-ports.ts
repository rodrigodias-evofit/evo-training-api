/**
 * Portas de leitura da ficha do aluno (`athlete_profiles.show_on_board` e `athlete_equipment`, HIST-ET-011).
 * O módulo `wods` não importa `athletes` (regra BR-2): a implementação é uma consulta SQL própria, em `infra/athlete-readers.ts`.
 * Rode sempre dentro do contexto da equipe, com transação aberta.
 */
export abstract class BoardOptInReader {
  /** Dos ids recebidos, devolve só os alunos que ativaram "aparecer no quadro da turma". */
  abstract optedIn(athleteIds: readonly string[]): Promise<ReadonlySet<string>>;
}

export abstract class AthleteEquipmentReader {
  /** Códigos de equipamento (`equipment_types`) que cada aluno tem. Aluno sem registro volta com conjunto vazio. */
  abstract equipmentOf(athleteIds: readonly string[]): Promise<ReadonlyMap<string, ReadonlySet<string>>>;
}
