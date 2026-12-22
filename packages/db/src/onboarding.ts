import type { Database, Division } from "./tenant-db.js";
import { DIVISION_LABELS } from "./tenant-db.js";

export type NewTenant = {
  slug: string;
  companyName?: string;
  owner: { email: string; name: string };
  isDemo?: boolean;
  createdBy?: string;
  /** Divisions to turn on. Defaults to Roofing only. The owner gets access to each one. */
  divisions?: Division[];
};

/**
 * Creates a tenant with generic default branding (slate palette, placeholder name,
 * no logo, settings marked as sample) and its first owner. Platform-level, audited.
 */
export async function createTenant(db: Database, input: NewTenant): Promise<{ tenantId: string; ownerId: string }> {
  const email = input.owner.email.trim().toLowerCase();
  return db.platform(async (tx) => {
    const tenant = await tx.one<{ id: string }>("INSERT INTO tenants (slug, is_demo) VALUES ($1, $2) RETURNING id", [
      input.slug,
      input.isDemo ?? false,
    ]);
    if (tenant === null) throw new Error("Tenant insert returned nothing.");
    // Every new company starts on Professional as a beta account (no charge) until platform staff change it.
    const plan = await tx.one<{ user_limit: number }>(
      "SELECT user_limit FROM platform_plans WHERE key = 'professional'",
    );
    await tx.query("UPDATE tenants SET user_limit = $2 WHERE id = $1", [tenant.id, plan?.user_limit ?? 15]);
    await tx.query("INSERT INTO tenant_subscriptions (tenant_id, plan_key, status) VALUES ($1, 'professional', $2)", [
      tenant.id,
      input.isDemo ? "complimentary" : "beta",
    ]);
    await tx.query("INSERT INTO tenant_settings (tenant_id, company_name) VALUES ($1, $2)", [
      tenant.id,
      input.companyName?.trim() || "Your Roofing Company",
    ]);
    const user = await tx.one<{ id: string }>(
      `INSERT INTO users (email, name) VALUES ($1, $2)
       ON CONFLICT (email) DO UPDATE SET email = EXCLUDED.email
       RETURNING id`,
      [email, input.owner.name.trim()],
    );
    if (user === null) throw new Error("User insert returned nothing.");
    await tx.query(
      `INSERT INTO memberships (tenant_id, user_id, role, status, can_search_all_divisions)
       VALUES ($1, $2, 'owner', 'invited', true)`,
      [tenant.id, user.id],
    );
    const divisions: Division[] = input.divisions?.length ? [...new Set(input.divisions)] : ["roofing"];
    for (const [i, division] of divisions.entries()) {
      await tx.query("INSERT INTO tenant_divisions (tenant_id, division, label, sort_order) VALUES ($1, $2, $3, $4)", [
        tenant.id,
        division,
        DIVISION_LABELS[division],
        i,
      ]);
      await tx.query("INSERT INTO membership_divisions (tenant_id, user_id, division) VALUES ($1, $2, $3)", [
        tenant.id,
        user.id,
        division,
      ]);
    }
    await tx.query(
      `INSERT INTO audit_log (tenant_id, actor_user_id, action, entity, entity_id, data)
       VALUES ($1, $2, 'tenant.created', 'tenant', $3, $4)`,
      [tenant.id, input.createdBy ?? null, tenant.id, JSON.stringify({ slug: input.slug, owner: email })],
    );
    return { tenantId: tenant.id, ownerId: user.id };
  });
}

export type CompanyRow = {
  id: string;
  slug: string;
  companyName: string;
  createdAt: Date;
  owners: string[];
  seats: number;
  seatsUsed: number;
};

/** Every contractor company on the platform, newest first. Platform staff only (caller checks). */
export async function listCompanies(db: Database): Promise<CompanyRow[]> {
  const rows = await db.platform((tx) =>
    tx.query<{
      id: string;
      slug: string;
      company_name: string;
      created_at: Date;
      owners: string[] | null;
      seats: number;
      seats_used: number;
    }>(
      `SELECT t.id, t.slug, s.company_name, t.created_at, t.user_limit AS seats,
              count(m.user_id) FILTER (WHERE m.role <> 'crew' AND m.status <> 'disabled')::int AS seats_used,
              array_agg(u.email ORDER BY u.email) FILTER (WHERE m.role = 'owner') AS owners
         FROM tenants t
         JOIN tenant_settings s ON s.tenant_id = t.id
         LEFT JOIN memberships m ON m.tenant_id = t.id
         LEFT JOIN users u ON u.id = m.user_id
        WHERE t.status = 'active'
        GROUP BY t.id, s.company_name
        ORDER BY t.created_at DESC`,
    ),
  );
  return rows.map((r) => ({
    id: r.id,
    slug: r.slug,
    companyName: r.company_name,
    createdAt: r.created_at,
    owners: r.owners ?? [],
    seats: r.seats,
    seatsUsed: r.seats_used,
  }));
}

/** Platform staff set how many office logins (not crew) a company's plan allows. */
export async function setSeatLimit(db: Database, input: { tenantId: string; seats: number }): Promise<string | null> {
  if (!Number.isInteger(input.seats) || input.seats < 1 || input.seats > 5000)
    return "Seats must be a whole number from 1 to 5,000.";
  return db.platform(async (tx) => {
    const used = await tx.one<{ n: number }>(
      "SELECT count(*)::int AS n FROM memberships WHERE tenant_id = $1 AND role <> 'crew' AND status <> 'disabled'",
      [input.tenantId],
    );
    if ((used?.n ?? 0) > input.seats) return `This company already uses ${used?.n} seats. Turn people off first.`;
    const row = await tx.one("UPDATE tenants SET user_limit = $2 WHERE id = $1 RETURNING id", [
      input.tenantId,
      input.seats,
    ]);
    await tx.query(
      "UPDATE tenant_subscriptions SET user_limit_override = $2, updated_at = now() WHERE tenant_id = $1",
      [input.tenantId, input.seats],
    );
    return row ? null : "That company wasn't found.";
  });
}

/** True when this email already belongs to someone who can sign in with a password. */
export async function hasPassword(db: Database, email: string): Promise<{ userId: string } | null> {
  const row = await db.platform((tx) =>
    tx.one<{ id: string }>("SELECT id FROM users WHERE email = $1 AND password_hash IS NOT NULL", [
      email.trim().toLowerCase(),
    ]),
  );
  return row ? { userId: row.id } : null;
}

/** An existing user who already has a password owns the new company right away (no invite needed). */
export async function activateOwner(db: Database, tenantId: string, userId: string): Promise<void> {
  await db.platform((tx) =>
    tx.query("UPDATE memberships SET status = 'active' WHERE tenant_id = $1 AND user_id = $2", [tenantId, userId]),
  );
}
