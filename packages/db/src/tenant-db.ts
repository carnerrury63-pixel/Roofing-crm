import pg from "pg";
import type { PoolClient, QueryResultRow } from "pg";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class TenantAccessError extends Error {
  override readonly name = "TenantAccessError";
}

/** The separate businesses inside one contractor. Each has its own customers, jobs, crews and prices. */
export type Division = "roofing" | "restoration";
export const DIVISIONS: readonly Division[] = ["roofing", "restoration"];
export const DIVISION_LABELS: Record<Division, string> = { roofing: "Roofing", restoration: "Restoration" };

/**
 * Restoration is paused for the roofing launch: it stays in the code and database but is hidden
 * unless this server sets RESTORATION_ENABLED=on. Roofing is always on.
 */
export function divisionEnabled(division: Division): boolean {
  return division === "roofing" || process.env.RESTORATION_ENABLED === "on";
}

export function isDivision(value: unknown): value is Division {
  return typeof value === "string" && (DIVISIONS as readonly string[]).includes(value);
}

export type TenantOptions = {
  /**
   * Which division this request works in. Division-scoped tables (customers, jobs, crews,
   * suppliers, price lists...) only show and accept rows from this division.
   * Omitted: the contractor's first active division (Roofing for every existing contractor).
   * App screens always pass the division from the signed-in session.
   */
  division?: Division;
};

/** The only handle app code gets for tenant data. Parameterised SQL only. */
export type TenantTx = {
  readonly tenantId: string;
  /** The division this transaction is limited to; null when the contractor has none active. */
  readonly division: Division | null;
  query<R extends QueryResultRow = QueryResultRow>(text: string, params?: readonly unknown[]): Promise<R[]>;
  one<R extends QueryResultRow = QueryResultRow>(text: string, params?: readonly unknown[]): Promise<R | null>;
};

/** Owner-level handle for platform admin, login and onboarding. Every use is audited by the caller. */
export type PlatformTx = {
  query<R extends QueryResultRow = QueryResultRow>(text: string, params?: readonly unknown[]): Promise<R[]>;
  one<R extends QueryResultRow = QueryResultRow>(text: string, params?: readonly unknown[]): Promise<R | null>;
};

export type Database = {
  /**
   * Runs fn in one transaction as app_user with app.tenant_id set, so row-level
   * security limits every statement to this tenant. Refuses unknown or suspended tenants.
   */
  withTenant<T>(tenantId: string, fn: (tx: TenantTx) => Promise<T>, options?: TenantOptions): Promise<T>;
  /** Runs fn in one transaction as the owner. Not for tenant feature code. */
  platform<T>(fn: (tx: PlatformTx) => Promise<T>): Promise<T>;
  close(): Promise<void>;
  readonly pool: pg.Pool;
};

/** Postgres text can't hold the zero character; a pasted or typed one would crash the save, so it's dropped. */
function clean(params: readonly unknown[]): unknown[] {
  return params.map((p) =>
    typeof p === "string"
      ? p.replaceAll("\u0000", "")
      : Array.isArray(p)
        ? p.map((x: unknown) => (typeof x === "string" ? x.replaceAll("\u0000", "") : x))
        : p,
  );
}

function handle(client: PoolClient) {
  return {
    async query<R extends QueryResultRow>(text: string, params: readonly unknown[] = []) {
      const result = await client.query<R>(text, clean(params));
      return result.rows;
    },
    async one<R extends QueryResultRow>(text: string, params: readonly unknown[] = []) {
      const result = await client.query<R>(text, clean(params));
      return result.rows[0] ?? null;
    },
  };
}

async function inTransaction<T>(pool: pg.Pool, fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const value = await fn(client);
    await client.query("COMMIT");
    return value;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    // RESET ROLE in case the connection is reused after an error mid-transaction.
    await client.query("RESET ROLE").catch(() => undefined);
    client.release();
  }
}

export function createDatabase(connectionString: string, options: { max?: number } = {}): Database {
  const pool = new pg.Pool({ connectionString, max: options.max ?? 5 });

  return {
    pool,
    async withTenant(tenantId, fn, options = {}) {
      if (!UUID.test(tenantId)) throw new TenantAccessError("Invalid tenant id.");
      if (options.division !== undefined && !isDivision(options.division)) {
        throw new TenantAccessError("Unknown division.");
      }
      return inTransaction(pool, async (client) => {
        const tenant = await client.query<{ status: string }>("SELECT status FROM tenants WHERE id = $1", [tenantId]);
        const status = tenant.rows[0]?.status;
        if (status === undefined) throw new TenantAccessError("Unknown tenant.");
        if (status !== "active") throw new TenantAccessError("This account is suspended.");
        const divisions = await client.query<{ division: Division }>(
          "SELECT division FROM tenant_divisions WHERE tenant_id = $1 AND active ORDER BY sort_order, division",
          [tenantId],
        );
        const active = divisions.rows.map((r) => r.division);
        let division: Division | null;
        if (options.division !== undefined) {
          if (!active.includes(options.division)) throw new TenantAccessError("That division isn't turned on.");
          division = options.division;
        } else {
          division = active[0] ?? null;
        }
        await client.query("SET LOCAL ROLE app_user");
        await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
        await client.query("SELECT set_config('app.division', $1, true)", [division ?? ""]);
        return fn({ tenantId, division, ...handle(client) });
      });
    },
    async platform(fn) {
      return inTransaction(pool, (client) => fn(handle(client)));
    },
    async close() {
      await pool.end();
    },
  };
}
