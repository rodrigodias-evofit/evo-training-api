/**
 * Apaga um banco temporário. Uma conexão que ainda está fechando (de outro papel) pode fazer o
 * `DROP ... WITH (FORCE)` falhar com 42501 ("permission denied to terminate process"). Tenta de novo
 * a cada 100 ms, por até 10 s, como `test/support/db.ts`. Outros erros sobem na hora.
 */
export async function dropDatabase(client, name) {
  for (let i = 0; ; i++) {
    try {
      await client.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      return;
    } catch (e) {
      if (e?.code !== '42501' || i >= 100) throw e;
      await new Promise((r) => setTimeout(r, 100));
    }
  }
}
