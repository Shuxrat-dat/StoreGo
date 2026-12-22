import "dotenv/config";
import { Client } from "pg";
import { isEmbedded } from "./native-db";

// Офлайн-установка на моноблоке: подписка без срока и тариф PRO (решение владельца 22.12.2026, D113). Продлить подписку без
// интернета некому, а пробные 3 дня остановили бы продажи. Работает только со встроенной базой: в облаке откажется.
async function main() {
  if (!isEmbedded(process.env)) throw new Error("Команда только для установки со встроенной базой. Ничего не изменено.");
  const db = new Client({ connectionString: process.env.MIGRATION_DATABASE_URL });
  await db.connect();
  try {
    await db.query("BEGIN");
    const { rowCount } = await db.query("UPDATE tenants SET plan = 'PRO'");
    await db.query(
      "UPDATE subscriptions SET status = 'ACTIVE', trial_ends_at = NULL, current_period_end = now() + interval '100 years', updated_at = now()",
    );
    await db.query("COMMIT");
    console.log(`Подписка без ограничения срока: магазинов ${rowCount}.`);
  } finally {
    await db.end();
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
