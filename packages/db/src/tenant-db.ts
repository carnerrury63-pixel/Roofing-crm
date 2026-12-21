import pg from "pg";
import type { PoolClient, QueryResultRow } from "pg";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class TenantAccessError extends Error {
  override readonly name = "TenantAccessError";
}

/** The only handle app code gets for tenant data. Parameterised SQL only. */
export type TenantTx = {
  readonly tenantId: string;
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
  withTenant<T>(tenantId: string, fn: (tx: TenantTx) => Promise<T>): Promise<T>;
  /** Runs fn in one transaction as the owner. Not for tenant feature code. */
  platform<T>(fn: (tx: PlatformTx) => Promise<T>): Promise<T>;
  close(): Promise<void>;
  readonly pool: pg.Pool;
};

function handle(client: PoolClient) {
  return {
    async query<R extends QueryResultRow>(text: string, params: readonly unknown[] = []) {
      const result = await client.query<R>(text, params as unknown[]);
      return result.rows;
    },
    async one<R extends QueryResultRow>(text: string, params: readonly unknown[] = []) {
      const result = await client.query<R>(text, params as unknown[]);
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
    async withTenant(tenantId, fn) {
      if (!UUID.test(tenantId)) throw new TenantAccessError("Invalid tenant id.");
      return inTransaction(pool, async (client) => {
        const tenant = await client.query<{ status: string }>("SELECT status FROM tenants WHERE id = $1", [tenantId]);
        const status = tenant.rows[0]?.status;
        if (status === undefined) throw new TenantAccessError("Unknown tenant.");
        if (status !== "active") throw new TenantAccessError("This account is suspended.");
        await client.query("SET LOCAL ROLE app_user");
        await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
        return fn({ tenantId, ...handle(client) });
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
