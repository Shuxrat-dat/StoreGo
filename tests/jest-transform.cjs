/* eslint-disable @typescript-eslint/no-require-imports -- Jest загружает этот файл как CommonJS */
// ts-jest + обход `import.meta.url` в сгенерированном клиенте Prisma
// (Jest запускает код как CommonJS, где import.meta недоступен).
const { TsJestTransformer } = require("ts-jest");

const inner = new TsJestTransformer({
  tsconfig: { module: "commonjs", jsx: "react-jsx" },
  diagnostics: false,
});

function patch(src) {
  return src.replace(/import\.meta\.url/g, 'require("node:url").pathToFileURL(__filename).href');
}

module.exports = {
  process(src, filename, options) {
    return inner.process(patch(src), filename, options);
  },
  getCacheKey(src, filename, options) {
    return inner.getCacheKey(patch(src), filename, options);
  },
};
