export const trioCheck = (reps: number): { ok: boolean; perAthlete: number | null } =>
  Number.isInteger(reps) && reps > 0 && reps % 3 === 0 ? { ok: true, perAthlete: reps / 3 } : { ok: false, perAthlete: null };
export const trioFooter = (reps: number): string | null => { const c = trioCheck(reps); return c.ok ? `÷3 por atleta: ${c.perAthlete}` : null; };
