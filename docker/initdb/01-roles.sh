#!/bin/sh
# Создаёт роль приложения pos_app (без суперправ, без BYPASSRLS, не владелец таблиц)
# и выдаёт ей права только на DML. Пароль берётся из APP_DB_PASSWORD (не из Git).
# Запускается автоматически при первом создании тома. Для уже существующего тома или
# другой БД: docker compose exec -T postgres sh /docker-entrypoint-initdb.d/01-roles.sh [имя_бд]
set -eu
DB="${1:-$POSTGRES_DB}"
: "${APP_DB_PASSWORD:?APP_DB_PASSWORD не задан}"

psql -v ON_ERROR_STOP=1 -v app_pw="$APP_DB_PASSWORD" -v owner="$POSTGRES_USER" -v db="$DB" \
  --username "$POSTGRES_USER" --dbname "$DB" <<'SQL'
SELECT format('CREATE ROLE pos_app LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE PASSWORD %L', :'app_pw')
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'pos_app') \gexec

REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO pos_app;
ALTER DEFAULT PRIVILEGES FOR ROLE :"owner" IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO pos_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO pos_app;
SQL
