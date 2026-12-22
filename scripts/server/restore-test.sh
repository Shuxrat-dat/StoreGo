#!/usr/bin/env bash
# Проверка восстановления на сервере: последняя копия из ~/storego/backups разворачивается во ВРЕМЕННОМ контейнере Postgres
# (рабочая база не затрагивается) и сверяется с рабочей базой по числу таблиц, пользователей, товаров и функций. Контейнер удаляется.
# Запуск: ssh deploy@сервер "bash -s" < scripts/server/restore-test.sh . Ожидаем: restore errors (lines): 0 и одинаковые строки.
set -u
cd ~/storego
LATEST="$(ls -1t backups/storego-*.sql.gz | head -1)"
echo "backup file: $LATEST ($(du -h "$LATEST" | cut -f1))"
docker rm -f restore-test >/dev/null 2>&1
docker run -d --name restore-test -m 250m -e POSTGRES_PASSWORD=restore_test_only -e POSTGRES_DB=restoretest postgres:16 >/dev/null
for i in $(seq 1 60); do sleep 2; docker logs restore-test 2>&1 | grep -q "init process complete" && docker exec restore-test pg_isready -U postgres -d restoretest >/dev/null 2>&1 && break; done
# Роль приложения нужна для GRANT внутри копии (как в боевой базе).
docker exec restore-test psql -U postgres -d restoretest -qAt -c "create role pos_app login nosuperuser nobypassrls; create role pos login superuser;" >/dev/null
gunzip -c "$LATEST" | docker exec -i restore-test psql -U postgres -d restoretest -q -v ON_ERROR_STOP=0 -o /dev/null 2>/tmp/restore-errors.txt
echo "restore errors (lines): $(grep -c . /tmp/restore-errors.txt)"
head -3 /tmp/restore-errors.txt | cut -c1-160
echo "--- restored DB:"
docker exec restore-test psql -U postgres -d restoretest -At -c "select 'tables='||(select count(*) from information_schema.tables where table_schema='public' and table_type='BASE TABLE')||' admins='||(select count(*) from platform_admins)||' tenants='||(select count(*) from tenants)||' users='||(select count(*) from users)||' products='||(select count(*) from products)||' functions='||(select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'admin\_%')"
echo "--- production DB:"
set -a; . ./.env; set +a
docker compose -f docker-compose.prod.yml exec -T postgres psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At -c "select 'tables='||(select count(*) from information_schema.tables where table_schema='public' and table_type='BASE TABLE')||' admins='||(select count(*) from platform_admins)||' tenants='||(select count(*) from tenants)||' users='||(select count(*) from users)||' products='||(select count(*) from products)||' functions='||(select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'admin\_%')"
docker rm -f restore-test >/dev/null && echo "temporary container removed"; rm -f /tmp/restore-errors.txt
