-- evo:destroys-data
DROP FUNCTION IF EXISTS gate_active_tenants();
DROP FUNCTION IF EXISTS gate_user_by_email(text);
DROP TABLE IF EXISTS audit_log;
DROP FUNCTION IF EXISTS audit_log_guard();
DROP TABLE IF EXISTS login_throttle;
DROP TABLE IF EXISTS terms_acceptances;
DROP TABLE IF EXISTS sessions;
DROP TABLE IF EXISTS consent_texts;
DROP TABLE IF EXISTS users;
DROP FUNCTION IF EXISTS users_adult_check();
DROP TABLE IF EXISTS teams;
