# Papéis do banco em produção

A API usa três papéis do PostgreSQL. O script `docker/initdb/00-roles.sql` cria os papéis só em desenvolvimento: lá o `evo_migrator` tem `CREATEDB` para criar os bancos de teste. Em produção, nenhum papel do projeto tem `CREATEDB`. Este documento traz o SQL de produção e a conferência.

## O que cada papel pode

| Papel | Atributos | Uso |
|---|---|---|
| `app` | `LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE` | A API e o trabalhador da fila (`DATABASE_URL`). A RLS vale sempre para ele. |
| `evo_ops` | `LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE` | Só os comandos de `src/cli` (`OPS_DATABASE_URL`). A RLS também vale para ele. |
| `evo_migrator` | `LOGIN NOSUPERUSER BYPASSRLS NOCREATEDB NOCREATEROLE` | Só as migrações (`prisma migrate deploy`) e `scripts/migrate-pgboss.mjs` (`MIGRATION_DATABASE_URL`). A API nunca usa este papel. |

A migração `202701010001_s0_platform_base` confere os papéis antes de criar qualquer tabela. Ela para com erro se `app` ou `evo_ops` não existirem, se `app` for superusuário ou tiver `BYPASSRLS`, ou se quem roda a migração não tiver `BYPASSRLS`.

## Antes de rodar

1. Use o usuário administrador do provedor. Ele precisa poder criar papéis e bancos.
2. Criar papel com `BYPASSRLS` exige superusuário. No PostgreSQL 16 e seguintes, um papel com `CREATEROLE` também pode, desde que ele mesmo tenha `BYPASSRLS`. Confira o que o provedor permite.
3. As senhas vêm de três variáveis de ambiente: `EVO_MIGRATOR_PASSWORD`, `EVO_APP_PASSWORD` e `EVO_OPS_PASSWORD`. Gere cada uma com `openssl rand -hex 32`. Nunca grave a senha em arquivo do repositório nem em commit.
4. O servidor pode gravar o comando `CREATE ROLE ... PASSWORD` no registro se `log_statement` for `ddl` ou `all`. Confira esse valor antes e, se preciso, desligue durante a criação.

## SQL de produção

Grave o bloco abaixo como `papeis-producao.sql` fora do repositório. Rode com:

```sh
psql "$ADMIN_DATABASE_URL" -v ON_ERROR_STOP=1 -v db_name=evo_training \
  -v migrator_pw="$EVO_MIGRATOR_PASSWORD" -v app_pw="$EVO_APP_PASSWORD" -v ops_pw="$EVO_OPS_PASSWORD" \
  -f papeis-producao.sql
```

```sql
-- Papéis. O psql troca :'variavel' pelo valor entre aspas; a senha não fica no arquivo.
SELECT format('CREATE ROLE evo_migrator LOGIN NOSUPERUSER BYPASSRLS NOCREATEDB NOCREATEROLE PASSWORD %L', :'migrator_pw')
 WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'evo_migrator') \gexec
SELECT format('CREATE ROLE app LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE PASSWORD %L', :'app_pw')
 WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app') \gexec
SELECT format('CREATE ROLE evo_ops LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE PASSWORD %L', :'ops_pw')
 WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'evo_ops') \gexec

-- Os mesmos limites de tempo do desenvolvimento para o papel da API.
ALTER ROLE app SET statement_timeout = '10s';
ALTER ROLE app SET lock_timeout = '3s';
ALTER ROLE app SET idle_in_transaction_session_timeout = '15s';

-- O banco. Quem cria é o administrador: nenhum papel do projeto tem CREATEDB.
SELECT format('CREATE DATABASE %I', :'db_name')
 WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = :'db_name') \gexec
SELECT format('REVOKE CONNECT ON DATABASE %I FROM PUBLIC', :'db_name') \gexec
SELECT format('GRANT CONNECT ON DATABASE %I TO app, evo_ops, evo_migrator', :'db_name') \gexec
-- CREATE no banco só para o evo_migrator: o scripts/migrate-pgboss.mjs cria o esquema pgboss.
SELECT format('GRANT CREATE ON DATABASE %I TO evo_migrator', :'db_name') \gexec

-- Dentro do banco: o esquema public é do evo_migrator; app e evo_ops só usam.
\connect :db_name
ALTER SCHEMA public OWNER TO evo_migrator;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO app, evo_ops;
ALTER DEFAULT PRIVILEGES FOR ROLE evo_migrator IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
```

O bloco pode rodar de novo: papel e banco que já existem não são recriados. Os `GRANT` e `REVOKE` repetidos não mudam nada.

Se o provedor recusar `ALTER SCHEMA public OWNER TO evo_migrator`, o administrador não é membro do papel. Nesse caso, rode `GRANT evo_migrator TO <administrador>;` antes e `REVOKE evo_migrator FROM <administrador>;` depois.

As tabelas, as políticas de RLS e as permissões de cada tabela vêm das migrações. Depois do SQL acima, rode as migrações com `MIGRATION_DATABASE_URL` (papel `evo_migrator`) e depois `node scripts/migrate-pgboss.mjs`.

## Conferir com `\du`

Conecte como administrador, rode `\du` e procure as três linhas. No PostgreSQL 16 e seguintes, a saída esperada é a abaixo; versões anteriores mostram também a coluna `Member of`.

```
                List of roles
  Role name   |  Attributes
--------------+------------
 app          |
 evo_migrator | Bypass RLS
 evo_ops      |
```

Coluna vazia quer dizer: entra no banco (`LOGIN`), sem superusuário, sem `BYPASSRLS`, sem `CREATEDB` e sem `CREATEROLE`. Qualquer outra palavra na coluna é um erro. Por exemplo, `Create DB` no `evo_migrator` é a configuração de desenvolvimento, e `Bypass RLS` no `app` ou no `evo_ops` derruba o isolamento entre equipes.

A mesma conferência em SQL:

```sql
SELECT rolname, rolsuper, rolbypassrls, rolcreatedb, rolcreaterole, rolcanlogin
  FROM pg_roles WHERE rolname IN ('app', 'evo_ops', 'evo_migrator') ORDER BY rolname;
```

O resultado certo tem `rolsuper`, `rolcreatedb` e `rolcreaterole` falsos nas três linhas, `rolcanlogin` verdadeiro nas três e `rolbypassrls` verdadeiro só na linha do `evo_migrator`.

## Trocar uma senha

Use a mesma forma, com a senha nova na variável:

```sh
printf '%s\n' "SELECT format('ALTER ROLE app PASSWORD %L', :'app_pw') \gexec" |
  psql "$ADMIN_DATABASE_URL" -v ON_ERROR_STOP=1 -v app_pw="$EVO_APP_PASSWORD" -f -
```

O comando passa o SQL pela entrada do `psql` porque a opção `-c` não troca as variáveis `:'...'`.

Depois atualize a URL do papel no ambiente e reinicie a API e o trabalhador. O passo de `log_statement` vale aqui também.
