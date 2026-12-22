import type { Database, Division, PlatformTx, TenantTx } from "./tenant-db.js";
import { DIVISION_LABELS, divisionEnabled, isDivision } from "./tenant-db.js";

/**
 * Turning a division on, and deciding who can use it, are owner-level actions.
 * They run as the platform (owner) role and are written to the audit log.
 */

async function audit(
  tx: PlatformTx,
  tenantId: string,
  actorUserId: string | null,
  action: string,
  entityId: string,
  data: Record<string, unknown>,
) {
  await tx.query(
    `INSERT INTO audit_log (tenant_id, actor_user_id, action, entity, entity_id, data)
     VALUES ($1, $2, $3, 'division', $4, $5)`,
    [tenantId, actorUserId, action, entityId, JSON.stringify(data)],
  );
}

function check(division: string): asserts division is Division {
  if (!isDivision(division)) throw new Error("Unknown division.");
}

/** Turns a division on for a contractor (or back on) and gives every owner access to it. */
export async function enableDivision(
  db: Database,
  input: { tenantId: string; division: Division; label?: string; actorUserId?: string },
): Promise<void> {
  check(input.division);
  const label = input.label?.trim() || DIVISION_LABELS[input.division];
  await db.platform(async (tx) => {
    await tx.query(
      `INSERT INTO tenant_divisions (tenant_id, division, label, sort_order, active)
       VALUES ($1, $2, $3, $4, true)
       ON CONFLICT (tenant_id, division) DO UPDATE SET active = true, label = EXCLUDED.label`,
      [input.tenantId, input.division, label, input.division === "roofing" ? 0 : 1],
    );
    await tx.query(
      `INSERT INTO membership_divisions (tenant_id, user_id, division)
       SELECT tenant_id, user_id, $2 FROM memberships WHERE tenant_id = $1 AND role = 'owner'
       ON CONFLICT DO NOTHING`,
      [input.tenantId, input.division],
    );
    await audit(tx, input.tenantId, input.actorUserId ?? null, "division.enabled", input.division, { label });
  });
}

/**
 * Turns a division off. Its data stays, nobody can open it, and sessions in it are sent
 * back to the division picker. At least one division must stay on.
 */
export async function disableDivision(
  db: Database,
  input: { tenantId: string; division: Division; actorUserId?: string },
): Promise<void> {
  check(input.division);
  await db.platform(async (tx) => {
    const others = await tx.one<{ n: number }>(
      "SELECT count(*)::int AS n FROM tenant_divisions WHERE tenant_id = $1 AND active AND division <> $2",
      [input.tenantId, input.division],
    );
    if ((others?.n ?? 0) === 0) throw new Error("At least one division has to stay on.");
    await tx.query("UPDATE tenant_divisions SET active = false WHERE tenant_id = $1 AND division = $2", [
      input.tenantId,
      input.division,
    ]);
    await audit(tx, input.tenantId, input.actorUserId ?? null, "division.disabled", input.division, {});
  });
}

/** Gives a person access to a division. */
export async function grantDivision(
  db: Database,
  input: { tenantId: string; userId: string; division: Division; actorUserId?: string },
): Promise<void> {
  check(input.division);
  await db.platform(async (tx) => {
    const on = await tx.one("SELECT 1 FROM tenant_divisions WHERE tenant_id = $1 AND division = $2 AND active", [
      input.tenantId,
      input.division,
    ]);
    if (on === null) throw new Error("Turn that division on first.");
    const member = await tx.one("SELECT 1 FROM memberships WHERE tenant_id = $1 AND user_id = $2", [
      input.tenantId,
      input.userId,
    ]);
    if (member === null) throw new Error("That person doesn't work for this company.");
    await tx.query(
      "INSERT INTO membership_divisions (tenant_id, user_id, division) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
      [input.tenantId, input.userId, input.division],
    );
    await audit(tx, input.tenantId, input.actorUserId ?? null, "division.granted", input.division, {
      user_id: input.userId,
    });
  });
}

/** Takes a person's access to a division away. Takes effect on their next click. */
export async function revokeDivision(
  db: Database,
  input: { tenantId: string; userId: string; division: Division; actorUserId?: string },
): Promise<void> {
  check(input.division);
  await db.platform(async (tx) => {
    await tx.query("DELETE FROM membership_divisions WHERE tenant_id = $1 AND user_id = $2 AND division = $3", [
      input.tenantId,
      input.userId,
      input.division,
    ]);
    await tx.query("UPDATE sessions SET division = NULL WHERE tenant_id = $1 AND user_id = $2 AND division = $3", [
      input.tenantId,
      input.userId,
      input.division,
    ]);
    await audit(tx, input.tenantId, input.actorUserId ?? null, "division.revoked", input.division, {
      user_id: input.userId,
    });
  });
}

/** Turns the unlocked, all-divisions search bar on or off for one person. */
export async function setCrossDivisionSearch(
  db: Database,
  input: { tenantId: string; userId: string; allowed: boolean; actorUserId?: string },
): Promise<void> {
  await db.platform(async (tx) => {
    const rows = await tx.query(
      "UPDATE memberships SET can_search_all_divisions = $3 WHERE tenant_id = $1 AND user_id = $2 RETURNING 1",
      [input.tenantId, input.userId, input.allowed],
    );
    if (rows.length === 0) throw new Error("That person doesn't work for this company.");
    await audit(tx, input.tenantId, input.actorUserId ?? null, "division.search_all_set", input.userId, {
      allowed: input.allowed,
    });
  });
}

export type DivisionInfo = { division: Division; label: string };

/** The divisions a contractor has turned on, in display order. */
export async function activeDivisions(tx: TenantTx | PlatformTx, tenantId: string): Promise<DivisionInfo[]> {
  const rows = await tx.query<DivisionInfo>(
    `SELECT division, label FROM tenant_divisions
      WHERE tenant_id = $1 AND active ORDER BY sort_order, division`,
    [tenantId],
  );
  return rows.filter((d) => divisionEnabled(d.division));
}

export type DivisionSearchResult = {
  division: Division;
  jobId: string;
  jobNumber: number | null;
  stage: string;
  customerName: string;
  phone: string | null;
  street: string;
  city: string;
};

/**
 * Finds customers in every division by name, street, email, phone or job number.
 * Only for people with the all-divisions search switch on: the database checks it,
 * refuses everyone else, and logs every search.
 */
export async function searchAllDivisions(
  tx: TenantTx,
  input: { userId: string; term: string; limit?: number },
): Promise<DivisionSearchResult[]> {
  const rows = await tx.query<{
    division: Division;
    job_id: string;
    job_number: number | null;
    stage: string;
    customer_name: string;
    phone: string | null;
    street: string;
    city: string;
  }>("SELECT * FROM app.search_all_divisions($1, $2, $3)", [input.userId, input.term, input.limit ?? 25]);
  return rows.map((r) => ({
    division: r.division,
    jobId: r.job_id,
    jobNumber: r.job_number,
    stage: r.stage,
    customerName: r.customer_name,
    phone: r.phone,
    street: r.street,
    city: r.city,
  }));
}

export type DivisionAccess = {
  divisions: { division: Division; label: string; active: boolean }[];
  people: { userId: string; name: string; role: string; divisions: Division[]; searchAll: boolean }[];
};

/** Which divisions are on, and which office people can use each one. Crews follow their crew's division. */
export async function divisionAccess(db: Database, tenantId: string): Promise<DivisionAccess> {
  return db.platform(async (tx) => {
    const on = await tx.query<{ division: string; label: string; active: boolean }>(
      "SELECT division, label, active FROM tenant_divisions WHERE tenant_id = $1",
      [tenantId],
    );
    const divisions = (["roofing", "restoration"] as const).filter(divisionEnabled).map((d) => {
      const row = on.find((r) => r.division === d);
      return { division: d, label: row?.label ?? DIVISION_LABELS[d], active: row?.active ?? false };
    });
    const people = await tx.query<{
      user_id: string;
      name: string;
      role: string;
      divisions: string[] | null;
      can_search_all_divisions: boolean;
    }>(
      `SELECT m.user_id, u.name, m.role, m.can_search_all_divisions,
              array_agg(md.division ORDER BY md.division) FILTER (WHERE md.division IS NOT NULL) AS divisions
         FROM memberships m JOIN users u ON u.id = m.user_id
         LEFT JOIN membership_divisions md ON md.tenant_id = m.tenant_id AND md.user_id = m.user_id
        WHERE m.tenant_id = $1 AND m.role <> 'crew' AND m.status <> 'disabled'
        GROUP BY m.user_id, u.name, m.role, m.can_search_all_divisions
        ORDER BY (m.role = 'owner') DESC, u.name`,
      [tenantId],
    );
    return {
      divisions,
      people: people.map((p) => ({
        userId: p.user_id,
        name: p.name,
        role: p.role,
        divisions: (p.divisions ?? []).filter(isDivision),
        searchAll: p.can_search_all_divisions,
      })),
    };
  });
}
