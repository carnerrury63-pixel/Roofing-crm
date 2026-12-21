import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase, MIGRATIONS_DIR } from "../../../test-support/db.js";
import { migrate, type Database } from "../src/index.js";

let db: Database;
let drop: () => Promise<void>;

beforeAll(async () => {
  ({ db, drop } = await freshDatabase());
});

afterAll(async () => drop());

describe("migrations", () => {
  it("are applied once and skipped afterwards", async () => {
    const again = await migrate(db.pool, MIGRATIONS_DIR);
    expect(again.applied).toEqual([]);
    expect(again.skipped).toContain("0001_tenancy.sql");
  });

  it("refuse to run when an applied file was edited", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "mig-"));
    await writeFile(path.join(dir, "0001_tenancy.sql"), "SELECT 1;");
    await expect(migrate(db.pool, dir)).rejects.toThrow(/was changed after it was applied/);
  });

  it("roll back a failing file completely", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "mig-"));
    await writeFile(
      path.join(dir, "0900_bad.sql"),
      "CREATE TABLE half_done (id int); SELECT broken_column FROM nowhere;",
    );
    await expect(migrate(db.pool, dir)).rejects.toThrow(/0900_bad.sql failed/);
    const exists = await db.platform((tx) => tx.one("SELECT to_regclass('half_done') AS t"));
    expect(exists).toEqual({ t: null });
  });
});
