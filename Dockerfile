# Образ StoreGo для сервера (DEPLOYMENT.md). Собирается на компьютере разработчика и отправляется на сервер
# (docker save | ssh ... docker load): на сервере с 1 ГБ памяти собирать нельзя. Один образ содержит и приложение (next start),
# и инструменты: миграции (prisma migrate deploy), создание владельца и администратора (tsx scripts/...).
FROM node:24-slim AS base
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

# Все зависимости для сборки. postinstall запускает prisma generate, поэтому нужны схема и конфиг.
FROM base AS deps
COPY package.json package-lock.json prisma.config.ts ./
COPY prisma ./prisma
RUN npm ci

FROM deps AS build
COPY . .
RUN npx prisma generate && npm run build && rm -rf .next/cache

# Итоговый образ: только рабочие зависимости + tsx для служебных скриптов.
FROM base AS runtime
ENV NODE_ENV=production
COPY package.json package-lock.json prisma.config.ts ./
COPY prisma ./prisma
RUN npm ci --omit=dev && npm cache clean --force
# tsx нужен служебным скриптам (владелец, администратор, рассыльщик Telegram). В package.json он devDependency, поэтому в одном дереве
# с --omit=dev npm его удаляет, и npx скачивал его из интернета при каждом запуске. Ставим отдельно и даём ссылку в node_modules/.bin.
RUN mkdir -p /opt/tsx && cd /opt/tsx && npm init -y > /dev/null && npm install tsx@4 && npm cache clean --force \
  && ln -s /opt/tsx/node_modules/.bin/tsx /app/node_modules/.bin/tsx
COPY --from=build /app/.next ./.next
# Служебным скриптам (scripts/lib/owner.ts) нужны файлы из src (например, src/modules/auth/schema.ts) и tsconfig для псевдонима @/.
# Сгенерированный клиент Prisma берём из сборки (в контекст он не входит, см. .dockerignore).
COPY tsconfig.json ./
COPY src ./src
COPY --from=build /app/src/generated ./src/generated
COPY public ./public
COPY next.config.ts ./
COPY scripts ./scripts
# Приложение работает не от root. Файлы остаются root-владельца и только на чтение; писать ему нужно лишь в .next/cache.
# Рекурсивный chown всего /app не делаем: он дублирует все файлы отдельным слоем (+1 ГБ к размеру образа).
RUN mkdir -p /app/.next/cache && chown node:node /app/.next/cache
USER node
EXPOSE 3000
CMD ["npx", "next", "start", "-H", "0.0.0.0", "-p", "3000"]
