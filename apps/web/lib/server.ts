import "server-only";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { createDatabase, type Database } from "@reroof/db";
import { readSession, type SessionUser } from "@reroof/auth";
import { resolveBranding, type Branding } from "@reroof/theme";

export const SESSION_COOKIE = "session";

let database: Database | null = null;

/** One pool per server instance. Small, because serverless instances are many and short-lived. */
export function db(): Database {
  if (database === null) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set.");
    database = createDatabase(url, { max: 3 });
  }
  return database;
}

export async function currentUser(): Promise<SessionUser | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  return readSession(db(), token);
}

/** For pages that need a signed-in person. */
export async function requireUser(): Promise<SessionUser> {
  const user = await currentUser();
  if (user === null) redirect("/login");
  return user;
}

export async function tenantBranding(tenantId: string): Promise<Branding> {
  const row = await db().withTenant(tenantId, (tx) =>
    tx.one<{ company_name: string; tagline: string; primary_color: string; secondary_color: string }>(
      "SELECT company_name, tagline, primary_color, secondary_color FROM tenant_settings",
    ),
  );
  return resolveBranding(
    row
      ? {
          companyName: row.company_name,
          tagline: row.tagline,
          primaryColor: row.primary_color,
          secondaryColor: row.secondary_color,
        }
      : null,
  );
}

/**
 * Form posts must come from this site. Browsers send Origin on POST; a missing or
 * foreign one is refused, which blocks other sites from submitting our forms.
 */
export function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export function cookieOptions(expires: Date) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    expires,
  };
}

export async function userAgent(): Promise<string | undefined> {
  return (await headers()).get("user-agent") ?? undefined;
}

/** People who can be the salesperson on a job: active office roles, not crew. */
export async function salesPeople(tenantId: string): Promise<{ id: string; name: string }[]> {
  return db().withTenant(tenantId, (tx) =>
    tx.query<{ id: string; name: string }>(
      `SELECT u.id, u.name FROM memberships m JOIN users u ON u.id = m.user_id
        WHERE m.role IN ('owner', 'manager', 'sales') AND m.status = 'active' ORDER BY u.name`,
    ),
  );
}

/** A message safe to show: our own plain-words errors pass through, database errors don't. */
export function friendlyError(e: unknown, fallback: string): string {
  if (e instanceof Error && !("code" in e)) return e.message.slice(0, 300);
  return fallback;
}
