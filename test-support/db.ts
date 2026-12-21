import { randomBytes } from "node:crypto";
import { copyFile, mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { inject } from "vitest";
import { createDatabase, createTenant, migrate, type Database } from "../packages/db/src/index.js";

export const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "../packages/db/migrations");

/**
 * A fresh, migrated database for one test file, owned by a non-superuser login role
 * (as on Neon), so row-level security is tested the way it runs in production.
 */
export async function freshDatabase(
  options: { migrateThrough?: string } = {},
): Promise<{ db: Database; url: string; drop: () => Promise<void> }> {
  const adminUrl = inject("pgAdminUrl");
  const suffix = randomBytes(4).toString("hex");
  const name = `t_${suffix}`;
  const role = `owner_${suffix}`;
  const password = randomBytes(12).toString("hex");
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`CREATE ROLE ${role} LOGIN PASSWORD '${password}' NOSUPERUSER NOBYPASSRLS CREATEROLE`);
  await admin.query(`CREATE DATABASE ${name} OWNER ${role}`);
  // app_user is cluster-wide. Production has one owner; tests have many, so the
  // superuser creates it once and lets each test owner use it.
  await admin.query(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
        CREATE ROLE app_user NOLOGIN NOBYPASSRLS;
      END IF;
    END $$`);
  await admin.query(`GRANT app_user TO ${role} WITH ADMIN OPTION`);
  await admin.end();

  const url = new URL(adminUrl);
  url.username = role;
  url.password = password;
  url.pathname = `/${name}`;
  const db = createDatabase(url.toString(), { max: 10 });
  // migrateThrough: stop after that file, to test upgrading a database that already has data.
  await migrate(db.pool, options.migrateThrough ? await migrationsThrough(options.migrateThrough) : MIGRATIONS_DIR);
  return {
    db,
    url: url.toString(),
    drop: async () => {
      await db.close();
      const cleanup = new pg.Client({ connectionString: adminUrl });
      await cleanup.connect();
      await cleanup.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      await cleanup.end();
    },
  };
}

/** Two tenants with different branding, used by every isolation test. */
export async function twoTenants(db: Database) {
  const a = await createTenant(db, {
    slug: "acme-roofing",
    companyName: "Acme Roofing",
    owner: { email: "owner@acme.example", name: "Ann Owner" },
  });
  const b = await createTenant(db, {
    slug: "summit-exteriors",
    companyName: "Summit Exteriors",
    owner: { email: "owner@summit.example", name: "Ben Owner" },
  });
  return { a, b };
}

/** A temp folder holding the migrations up to and including `last`. */
export async function migrationsThrough(last: string): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "mig-through-"));
  for (const file of (await readdir(MIGRATIONS_DIR)).sort()) {
    if (file > last) break;
    await copyFile(path.join(MIGRATIONS_DIR, file), path.join(dir, file));
  }
  return dir;
}
