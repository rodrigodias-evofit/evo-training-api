/**
 * Portas de leitura dos dados do aluno que a HIST-ET-011 vai criar (`athlete_profiles.show_on_board` e `athlete_equipment`).
 * O módulo `wods` não importa `athletes` (regra BR-2), então a implementação final vai ser uma consulta SQL própria
 * em `infra/`, no lugar de `ProvisionalAthleteReaders`. Rode sempre dentro do contexto da equipe.
 */
export abstract class BoardOptInReader {
  /** Dos ids recebidos, devolve só os alunos que ativaram "aparecer no quadro da turma". */
  abstract optedIn(athleteIds: readonly string[]): Promise<ReadonlySet<string>>;
}

export abstract class AthleteEquipmentReader {
  /** Códigos de equipamento (`equipment_types`) que cada aluno tem. Aluno sem registro volta com conjunto vazio. */
  abstract equipmentOf(athleteIds: readonly string[]): Promise<ReadonlyMap<string, ReadonlySet<string>>>;
}
