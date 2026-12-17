export interface PersonPii {
  name: string | null;
  email: string | null;
  phone: string | null;
  birthDate: string | null; // AAAA-MM-DD
}

/** B7: quem chama não monta a lista à mão. Nome, e-mail e telefone do aluno e do treinador, e as três grafias da data de nascimento. */
export function buildForbidden(people: { athlete: PersonPii; coach: PersonPii }): string[] {
  const out = new Set<string>();
  for (const p of [people.athlete, people.coach]) {
    for (const v of [p.name, p.email, p.phone]) if (v && v.trim().length >= 3) out.add(v.trim());
    if (p.birthDate) {
      const [y, m, d] = p.birthDate.split('-');
      out.add(p.birthDate);
      out.add(`${d}/${m}/${y}`);
      out.add(`${d}${m}${y}`);
    }
  }
  return [...out];
}
