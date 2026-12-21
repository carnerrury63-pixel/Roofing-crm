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
