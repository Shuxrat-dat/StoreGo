import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, statSync } from "node:fs";
import { stamp } from "./lib";
import { writeLinksManifest } from "./relink";

// Готовая сборка для моноблока: собирает проект и пакует в release/storego-<дата>.tar.gz без node_modules и секретов.
// На моноблоке: распаковать, npm ci (нужен интернет один раз), npm run ops:make-env, npm run ops:start.
// Запуск на машине разработчика: npm run release
const INCLUDE = [".next", "public", "prisma", "scripts", "src", "docs/RUNBOOK.md", "docs/TELEGRAM_BOT.md", "docs/PILOT_DEVICES.md", "package.json", "package-lock.json", "next.config.ts", "tsconfig.json", "prisma.config.ts", "docker-compose.yml", "docker", ".env.example", "components.json", "postcss.config.mjs"];
// .next/node_modules — абсолютные ссылки на папку разработчика (восстанавливаются при запуске, см. relink.ts), .next/dev — кэш режима разработки.
const EXCLUDE = [".next/cache", ".next/dev", ".next/node_modules", "src/generated"];

function main() {
  const build = spawnSync("npm run build", { shell: true, stdio: "inherit" });
  if (build.status !== 0) throw new Error("Сборка не удалась, релиз не создан.");

  console.log(`Внешние пакеты сборки (ссылки в .next/node_modules): ${writeLinksManifest(process.cwd())}`);

  mkdirSync("release", { recursive: true });
  const file = `release/storego-${stamp()}.tar.gz`;
  const existing = INCLUDE.filter((p) => {
    try {
      statSync(p);
      return true;
    } catch {
      return false;
    }
  });
  const tar = spawnSync("tar", ["-czf", file, ...EXCLUDE.map((e) => `--exclude=${e}`), ...existing], { stdio: "inherit" });
  if (tar.status !== 0) throw new Error("tar не создал архив.");

  const size = (statSync(file).size / 1024 / 1024).toFixed(1);
  const sha = createHash("sha256").update(readFileSync(file)).digest("hex");
  console.log(`Релиз: ${file} (${size} МБ)\nSHA-256: ${sha}`);
}

try {
  main();
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
}
