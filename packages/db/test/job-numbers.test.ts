import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase, twoTenants } from "../../../test-support/db.js";
import { allocateJobNumber, type Database } from "../src/index.js";

let db: Database;
let drop: () => Promise<void>;
let a: { tenantId: string };
let b: { tenantId: string };

beforeAll(async () => {
  ({ db, drop } = await freshDatabase());
  ({ a, b } = await twoTenants(db));
});

afterAll(async () => drop());

describe("job numbers", () => {
  it("start at 1001 and count up separately for each tenant", async () => {
    const a1 = await db.withTenant(a.tenantId, allocateJobNumber);
    const a2 = await db.withTenant(a.tenantId, allocateJobNumber);
    const b1 = await db.withTenant(b.tenantId, allocateJobNumber);
    expect([a1, a2, b1]).toEqual([1001, 1002, 1001]);
  });

  it("never hand out the same number twice under concurrent sales", async () => {
    const numbers = await Promise.all(Array.from({ length: 25 }, () => db.withTenant(a.tenantId, allocateJobNumber)));
    const sorted = [...numbers].sort((x, y) => x - y);
    expect(new Set(numbers).size).toBe(25);
    expect(sorted[0]).toBe(1003);
    expect(sorted[24]).toBe(1027);
  });

  it("a sale that rolls back gives its number back", async () => {
    await expect(
      db.withTenant(b.tenantId, async (tx) => {
        await allocateJobNumber(tx);
        throw new Error("contract failed to save");
      }),
    ).rejects.toThrow("contract failed to save");
    expect(await db.withTenant(b.tenantId, allocateJobNumber)).toBe(1002);
  });
});
