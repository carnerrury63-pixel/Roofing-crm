import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase, twoTenants } from "../../../test-support/db.js";
import { TenantAccessError, type Database } from "../src/index.js";

let db: Database;
let drop: () => Promise<void>;
let a: { tenantId: string; ownerId: string };
let b: { tenantId: string; ownerId: string };

beforeAll(async () => {
  ({ db, drop } = await freshDatabase());
  ({ a, b } = await twoTenants(db));
  for (const t of [a, b]) {
    await db.withTenant(t.tenantId, async (tx) => {
      await tx.query("INSERT INTO api_keys (name, prefix, key_hash, scopes) VALUES ($1, $2, 'h', '{leads:write}')", [
        "website",
        `pk_${t.tenantId.slice(0, 8)}`,
      ]);
      await tx.query("INSERT INTO audit_log (action, entity) VALUES ('test.event', 'test')");
    });
  }
});

afterAll(async () => drop());

describe("tenant isolation in the database", () => {
  it("each tenant reads only its own settings", async () => {
    const seenByA = await db.withTenant(a.tenantId, (tx) =>
      tx.query<{ company_name: string }>("SELECT company_name FROM tenant_settings"),
    );
    const seenByB = await db.withTenant(b.tenantId, (tx) =>
      tx.query<{ company_name: string }>("SELECT company_name FROM tenant_settings"),
    );
    expect(seenByA.map((r) => r.company_name)).toEqual(["Acme Roofing"]);
    expect(seenByB.map((r) => r.company_name)).toEqual(["Summit Exteriors"]);
  });

  it("lists only the tenant's own keys, memberships and audit rows", async () => {
    await db.withTenant(a.tenantId, async (tx) => {
      const keys = await tx.query<{ tenant_id: string }>("SELECT tenant_id FROM api_keys");
      const members = await tx.query<{ tenant_id: string }>("SELECT tenant_id FROM memberships");
      const audit = await tx.query<{ tenant_id: string }>("SELECT tenant_id FROM audit_log");
      for (const rows of [keys, members, audit]) {
        expect(rows.length).toBeGreaterThan(0);
        expect(rows.every((r) => r.tenant_id === a.tenantId)).toBe(true);
      }
    });
  });

  it("cannot read another tenant's row even by its exact id", async () => {
    const row = await db.withTenant(a.tenantId, (tx) =>
      tx.one("SELECT * FROM tenant_settings WHERE tenant_id = $1", [b.tenantId]),
    );
    expect(row).toBeNull();
  });

  it("cannot write a row into another tenant", async () => {
    await expect(
      db.withTenant(a.tenantId, (tx) =>
        tx.query("INSERT INTO audit_log (tenant_id, action, entity) VALUES ($1, 'x', 'x')", [b.tenantId]),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it("cannot update or move another tenant's rows", async () => {
    const updated = await db.withTenant(a.tenantId, (tx) =>
      tx.query("UPDATE tenant_settings SET company_name = 'Hijacked' WHERE tenant_id = $1 RETURNING 1", [b.tenantId]),
    );
    expect(updated).toHaveLength(0);
    await expect(
      db.withTenant(a.tenantId, (tx) => tx.query("UPDATE api_keys SET tenant_id = $1", [b.tenantId])),
    ).rejects.toThrow(/row-level security/);
    const bName = await db.withTenant(b.tenantId, (tx) =>
      tx.one<{ company_name: string }>("SELECT company_name FROM tenant_settings"),
    );
    expect(bName?.company_name).toBe("Summit Exteriors");
  });

  it("new rows get the current tenant automatically", async () => {
    const row = await db.withTenant(b.tenantId, (tx) =>
      tx.one<{ tenant_id: string }>("INSERT INTO audit_log (action, entity) VALUES ('y', 'y') RETURNING tenant_id"),
    );
    expect(row?.tenant_id).toBe(b.tenantId);
  });

  it("the audit log is append-only for the app", async () => {
    await expect(db.withTenant(a.tenantId, (tx) => tx.query("DELETE FROM audit_log"))).rejects.toThrow(
      /permission denied/,
    );
    await expect(db.withTenant(a.tenantId, (tx) => tx.query("UPDATE audit_log SET action = 'z'"))).rejects.toThrow(
      /permission denied/,
    );
  });

  it("tenant code cannot read the tenants table or password hashes", async () => {
    await expect(db.withTenant(a.tenantId, (tx) => tx.query("SELECT * FROM tenants"))).rejects.toThrow(
      /permission denied/,
    );
    await expect(db.withTenant(a.tenantId, (tx) => tx.query("SELECT password_hash FROM users"))).rejects.toThrow(
      /permission denied/,
    );
  });

  it("sees only people who belong to the current tenant", async () => {
    const emails = await db.withTenant(a.tenantId, (tx) => tx.query<{ email: string }>("SELECT email FROM users"));
    expect(emails.map((r) => r.email)).toEqual(["owner@acme.example"]);
  });

  it("no tenant in context means no rows, never all rows", async () => {
    const count = await db.platform(async (tx) => {
      await tx.query("SET LOCAL ROLE app_user");
      return tx.one<{ n: string }>("SELECT count(*) AS n FROM tenant_settings");
    });
    expect(Number(count?.n)).toBe(0);
  });

  it("refuses bad, unknown and suspended tenants", async () => {
    await expect(db.withTenant("not-a-uuid", async () => 1)).rejects.toBeInstanceOf(TenantAccessError);
    await expect(db.withTenant("00000000-0000-4000-8000-000000000000", async () => 1)).rejects.toThrow(
      /Unknown tenant/,
    );
    await db.platform((tx) => tx.query("UPDATE tenants SET status = 'suspended' WHERE id = $1", [b.tenantId]));
    await expect(db.withTenant(b.tenantId, async () => 1)).rejects.toThrow(/suspended/);
    await db.platform((tx) => tx.query("UPDATE tenants SET status = 'active' WHERE id = $1", [b.tenantId]));
  });

  it("a pooled connection does not keep the previous tenant", async () => {
    for (let i = 0; i < 20; i += 1) {
      const t = i % 2 === 0 ? a : b;
      const rows = await db.withTenant(t.tenantId, (tx) =>
        tx.query<{ tenant_id: string }>("SELECT tenant_id FROM tenant_settings"),
      );
      expect(rows.map((r) => r.tenant_id)).toEqual([t.tenantId]);
    }
    const leaked = await db.platform((tx) =>
      tx.one<{ role: string; tenant: string | null }>(
        "SELECT current_user AS role, current_setting('app.tenant_id', true) AS tenant",
      ),
    );
    expect(leaked?.role).not.toBe("app_user");
    expect(leaked?.tenant ?? "").toBe("");
  });
});

describe("generic defaults for a new tenant", () => {
  it("starts with the neutral slate palette, no logo, settings marked as sample", async () => {
    const s = await db.withTenant(a.tenantId, (tx) =>
      tx.one<{
        primary_color: string;
        secondary_color: string;
        logo_path: string | null;
        is_sample: boolean;
        time_zone: string;
      }>("SELECT primary_color, secondary_color, logo_path, is_sample, time_zone FROM tenant_settings"),
    );
    expect(s).toEqual({
      primary_color: "#2563EB",
      secondary_color: "#1E293B",
      logo_path: null,
      is_sample: true,
      time_zone: "America/Chicago",
    });
  });
});
