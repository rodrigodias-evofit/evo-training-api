-- psql -v ON_ERROR_STOP=1 -v migrator_pw=... -v app_pw=... -v ops_pw=... -d evo_dev -f 00-roles.sql  (como superusuário do contêiner)
SELECT format('CREATE ROLE evo_migrator LOGIN NOSUPERUSER BYPASSRLS CREATEDB PASSWORD %L', :'migrator_pw')
 WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'evo_migrator') \gexec
SELECT format('CREATE ROLE app LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE PASSWORD %L', :'app_pw')
 WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app') \gexec
SELECT format('CREATE ROLE evo_ops LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE PASSWORD %L', :'ops_pw')
 WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'evo_ops') \gexec

ALTER ROLE app SET statement_timeout = '10s';
ALTER ROLE app SET lock_timeout = '3s';
ALTER ROLE app SET idle_in_transaction_session_timeout = '15s';

-- CREATEDB do evo_migrator existe só em desenvolvimento (criar bancos de teste a partir do modelo).
ALTER SCHEMA public OWNER TO evo_migrator;
GRANT CONNECT ON DATABASE evo_dev TO app, evo_ops, evo_migrator;
GRANT USAGE ON SCHEMA public TO app, evo_ops;
ALTER DEFAULT PRIVILEGES FOR ROLE evo_migrator IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
