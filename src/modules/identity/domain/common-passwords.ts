/**
 * Senhas comuns com 10 caracteres ou mais (as mais curtas já caem pela regra de tamanho). Lista curta, embutida, sem arquivo baixado.
 * A comparação ignora maiúsculas e espaços nas pontas. Uma senha feita de um caractere só repetido também conta como comum.
 */
const LIST = [
  '0123456789', '1234567890', '12345678910', '1234567890a', '123456789a', '123456789@', 'a123456789', 'a1234567890',
  '0987654321', '9876543210', '1111111111', '0000000000', '1234512345', '1122334455', '1212121212', '1231231231',
  'qwertyuiop', 'qwertyuiop1', 'qwerty1234', 'qwerty12345', '1q2w3e4r5t', '1q2w3e4r5t6y', 'q1w2e3r4t5', 'qazwsxedc1',
  'asdfghjkl1', 'zxcvbnm123', 'abcdefghij', 'abc1234567', 'abcd123456', 'abcde12345', 'abc123456789',
  'password12', 'password123', 'password1234', 'password!1', 'passw0rd123', 'iloveyou12', 'iloveyou123',
  'senha12345', 'senha123456', 'senha1234567', 'minhasenha', 'minhasenha1', 'minhasenha123', 'senhasenha',
  'mudar12345', 'mudar123456', 'mudarsenha', 'trocar1234', 'trocarsenha', 'novasenha123', 'admin12345', 'admin123456',
  'administrador', 'brasil1234', 'brasil12345', 'treino12345', 'treino123456', 'academia123', 'evotraining', 'evotraining1',
  'evotraining123',
];
const COMMON: ReadonlySet<string> = new Set(LIST);

export function isCommonPassword(plain: string): boolean {
  const p = plain.trim().toLowerCase();
  if (p.length > 0 && [...p].every((c) => c === p[0])) return true;
  return COMMON.has(p);
}
