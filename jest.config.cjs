/** @type {import('jest').Config} */
module.exports = {
  testEnvironment: "node",
  testMatch: ["<rootDir>/tests/**/*.test.ts"],
  globalSetup: "<rootDir>/tests/global-setup.cjs",
  setupFiles: ["<rootDir>/tests/setup-env.cjs"],
  transform: { "^.+\\.tsx?$": "<rootDir>/tests/jest-transform.cjs" },
  moduleNameMapper: {
    "^@/(.*)$": "<rootDir>/src/$1",
    // Сгенерированный клиент Prisma импортирует "./x.js" вместо "./x.ts".
    "^(\\.{1,2}/.*)\\.js$": "$1",
  },
  // Тесты используют одну БД и чистят её между тестами.
  maxWorkers: 1,
};
