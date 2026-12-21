import EmbeddedPostgres from "embedded-postgres";
import { randomBytes } from "node:crypto";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  export interface ProvidedContext {
    pgAdminUrl: string;
  }
}

/** Starts one throwaway Postgres for the whole run. Tests create their own databases in it. */
export default async function setup(project: TestProject) {
  if (process.env.TEST_DATABASE_ADMIN_URL) {
    project.provide("pgAdminUrl", process.env.TEST_DATABASE_ADMIN_URL);
    return;
  }
  // embedded-postgres creates the folder itself; when run as root it hands it to a non-root user.
  const dir = path.join(tmpdir(), `reroof-pg-${randomBytes(4).toString("hex")}`);
  const port = 55000 + Math.floor(Math.random() * 5000);
  const server = new EmbeddedPostgres({
    databaseDir: dir,
    user: "owner",
    password: "test-only",
    port,
    persistent: false,
    onLog: () => undefined,
  });
  await server.initialise();
  await server.start();
  project.provide("pgAdminUrl", `postgres://owner:test-only@127.0.0.1:${port}/postgres`);
  return async () => {
    await server.stop();
    await rm(dir, { recursive: true, force: true });
  };
}
