import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";

// Next.js (Turbopack) при сборке кладёт в .next/node_modules ссылки вида pg-<хеш> -> <проект>/node_modules/pg. Они абсолютные
// (указывают в папку разработчика) и в архив релиза не попадают: tar в Windows без прав не умеет их создавать.
// При сборке релиза список запоминается в .next/external-links.json, при запуске на моноблоке ссылки создаются заново
// (junction в Windows не требует прав администратора).
export type ExternalLinks = Record<string, string>;
export const LINKS_FILE = path.join(".next", "external-links.json");
const SAFE = /^(@[\w.-]+\/)?[\w.-]+$/;

// Имя пакета из цели ссылки: всё, что после последнего /node_modules/.
export function packageOfTarget(target: string): string | null {
  const t = target.replace(/\\/g, "/");
  const i = t.lastIndexOf("/node_modules/");
  const pkg = i < 0 ? "" : t.slice(i + "/node_modules/".length);
  return SAFE.test(pkg) ? pkg : null;
}

// Сборка релиза: список ссылок из .next/node_modules.
export function collectExternalLinks(root: string): ExternalLinks {
  const base = path.join(root, ".next", "node_modules");
  const out: ExternalLinks = {};
  const walk = (rel: string) => {
    for (const entry of readdirSync(path.join(base, rel), { withFileTypes: true })) {
      const r = rel ? `${rel}/${entry.name}` : entry.name;
      const full = path.join(base, r);
      if (lstatSync(full).isSymbolicLink()) {
        const pkg = packageOfTarget(readlinkSync(full));
        if (pkg) out[r] = pkg;
      } else if (entry.isDirectory()) walk(r);
    }
  };
  if (existsSync(base)) walk("");
  return out;
}

export function writeLinksManifest(root: string): number {
  const links = collectExternalLinks(root);
  writeFileSync(path.join(root, LINKS_FILE), JSON.stringify(links, null, 2));
  return Object.keys(links).length;
}

// Запуск на моноблоке: создаёт недостающие или «битые» ссылки. Возвращает число созданных и список пакетов, которых нет в node_modules.
export function restoreExternalLinks(root: string): { created: number; missing: string[] } {
  const file = path.join(root, LINKS_FILE);
  if (!existsSync(file)) return { created: 0, missing: [] };
  const links = JSON.parse(readFileSync(file, "utf8")) as ExternalLinks;
  let created = 0;
  const missing: string[] = [];
  for (const [name, pkg] of Object.entries(links)) {
    if (!SAFE.test(name) || !SAFE.test(pkg)) continue;
    const target = path.join(root, "node_modules", pkg);
    const link = path.join(root, ".next", "node_modules", name);
    if (!existsSync(target)) {
      missing.push(pkg);
      continue;
    }
    if (existsSync(link)) continue;
    rmSync(link, { force: true, recursive: true });
    mkdirSync(path.dirname(link), { recursive: true });
    symlinkSync(target, link, "junction");
    created++;
  }
  return { created, missing };
}
