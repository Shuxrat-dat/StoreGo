/* eslint-disable @typescript-eslint/no-require-imports -- Jest загружает этот файл как CommonJS */
// Выполняется в каждом тестовом процессе до загрузки кода приложения:
// приложение подключается к тестовой БД ролью pos_app.
const { getTestUrls } = require("./test-env.cjs");

process.env.DATABASE_URL = getTestUrls().appUrl;
