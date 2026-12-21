// Applies database migrations. Run on each deploy, before the new code serves traffic:
//   DATABASE_URL=... node scripts/migrate.ts
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createDatabase, migrate } from "@reroof/db";

const url = process.env.DATABASE_URL;
if (!url) {
  process.stderr.write("Set DATABASE_URL first.\n");
  process.exit(1);
}
const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../packages/db/migrations");
const db = createDatabase(url, { max: 1 });
try {
  const result = await migrate(db.pool, dir);
  process.stdout.write(`Applied: ${result.applied.join(", ") || "none"}\n`);
} finally {
  await db.close();
}
