# POS (рабочее название)

SaaS-система учёта и кассы для магазинов Узбекистана. Документация — в `docs/`.

## Запуск

1. Требуется Node.js LTS и Docker Desktop.
2. `cp .env.example .env` (при необходимости поправьте значения).
3. `docker compose up -d` — поднимает PostgreSQL на порту 5433 хоста (проверка: `docker compose ps`, статус healthy).
4. `npm install`, затем `npm run db:migrate` и (только dev) `npm run db:seed`
5. `npm run dev` — приложение на http://localhost:3000

Роль `pos_app` создаётся при первом создании тома. Для существующего тома: `docker compose up -d`, затем
`docker compose exec -T postgres sh /docker-entrypoint-initdb.d/01-roles.sh`.

## Команды

`npm run lint` · `npm run typecheck` · `npm run format` · `npm run build`
