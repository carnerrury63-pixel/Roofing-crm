// Every office route that changes something must refuse while a company is read-only (unpaid or cancelled).
// This catches a new route added without the check.
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const API = path.resolve(import.meta.dirname, "../../../apps/web/app/api");
// Billing must stay open so the owner can pay; the others aren't company changes.
const EXEMPT = ["admin", "auth", "appearance", "billing", "cron", "division", "crew"];

function routes(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) return routes(p);
    return name === "route.ts" ? [p] : [];
  });
}

describe("read-only accounts", () => {
  it("every office route that changes something checks for read-only", () => {
    const missing = routes(API)
      .filter((f) => !EXEMPT.includes(path.relative(API, f).split(path.sep)[0] ?? ""))
      .filter((f) => {
        const src = readFileSync(f, "utf8");
        return /export async function (POST|PUT|PATCH|DELETE)/.test(src) && src.includes("currentWorkingUser()");
      })
      .filter((f) => !readFileSync(f, "utf8").includes("readOnlyBlock("))
      .map((f) => path.relative(API, f));
    expect(missing).toEqual([]);
  });
});
