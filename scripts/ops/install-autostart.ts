import { spawnSync } from "node:child_process";
import path from "node:path";

// Автозапуск кассы и ночной копии.
//   npm run ops:autostart -- --dry-run   показать, что будет создано
//   npm run ops:autostart                создать задания Планировщика Windows (запуск при входе в систему и копия в 03:00)
//   npm run ops:autostart -- --remove    удалить эти два задания
// Linux: скрипт только печатает пример службы systemd, ничего не устанавливает.
const dry = process.argv.includes("--dry-run");
const remove = process.argv.includes("--remove");
const root = process.cwd();
const posCmd = path.join(root, "scripts", "ops", "run-pos.cmd");
const backupCmd = path.join(root, "scripts", "ops", "run-backup.cmd");

const tasks = [
  { name: "StoreGo POS", create: ["/Create", "/TN", "StoreGo POS", "/TR", `"${posCmd}"`, "/SC", "ONLOGON", "/RL", "LIMITED", "/F"] },
  { name: "StoreGo Backup", create: ["/Create", "/TN", "StoreGo Backup", "/TR", `"${backupCmd}"`, "/SC", "DAILY", "/ST", "03:00", "/RL", "LIMITED", "/F"] },
];

if (process.platform !== "win32") {
  console.log(`Linux: пример службы /etc/systemd/system/storego.service (установите сами, подставьте пользователя):
[Unit]
Description=StoreGo POS
After=network.target docker.service

[Service]
WorkingDirectory=${root}
ExecStart=${process.execPath} node_modules/tsx/dist/cli.mjs scripts/ops/start.ts
Restart=always
User=storego

[Install]
WantedBy=multi-user.target

Ночная копия: cron "0 3 * * * cd ${root} && ${process.execPath} node_modules/tsx/dist/cli.mjs scripts/ops/backup.ts >> logs/backup.log 2>&1"`);
  process.exit(0);
}

// Ошибка одного задания не мешает остальным: без прав администратора «StoreGo POS» (при входе в Windows) не создаётся,
// а ночная копия создаться может.
let failed = 0;
for (const task of tasks) {
  const args = remove ? ["/Delete", "/TN", task.name, "/F"] : task.create;
  console.log(`schtasks ${args.join(" ")}`);
  if (dry) continue;
  const r = spawnSync("schtasks", args, { encoding: "utf8" });
  if (r.status !== 0) {
    failed++;
    console.error(`Не удалось (${task.name}): ${(r.stderr || r.stdout).trim()}`);
    continue;
  }
  console.log(remove ? `Задание «${task.name}» удалено.` : `Задание «${task.name}» создано.`);
}
if (dry) console.log("(пробный запуск: ничего не создано)");
if (failed > 0) {
  if (!remove) console.error("Задание при входе в Windows создаёт только администратор: запустите эту команду (или установщик) от имени администратора.");
  process.exit(1);
}
