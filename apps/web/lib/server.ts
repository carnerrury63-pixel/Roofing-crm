import { NextResponse } from "next/server";
import { cache } from "react";
import "server-only";
import { SINGLE_COMPANY_SITE } from "@/lib/product";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { createDatabase, type Database, type Division, type TenantTx } from "@reroof/db";
import { readSession, setSessionDivision, type SessionUser } from "@reroof/auth";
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

export const currentUser = cache(async (): Promise<SessionUser | null> => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const user = await readSession(db(), token);
  // Only sessions signed in with a work email need the check; everyone else skips it (no extra database trip).
  if (user === null || (user.method !== "google" && user.method !== "microsoft")) return user;
  // People who sign in with their work email: every 15 minutes or so, ask Google or Microsoft whether that
  // account still works. If the company shut it off, this is the click that signs them out.
  const { checkLinkedAccounts } = await import("./identity-check");
  const r = await checkLinkedAccounts({ userId: user.userId, limit: 2 }).catch(() => ({ locked: 0 }));
  return r.locked > 0 ? readSession(db(), token) : user;
});

/** A signed-in person who is working inside one division. */
export type WorkingUser = SessionUser & { division: Division };

function isWorking(user: SessionUser | null): user is WorkingUser {
  return user !== null && user.division !== null;
}

/** For office API routes: the signed-in office person, only once they're inside a division. Never crew. */
export async function currentWorkingUser(): Promise<WorkingUser | null> {
  const user = await currentUser();
  return isWorking(user) && user.role !== "crew" ? user : null;
}

/** Shown when an unpaid or cancelled company tries to change something. */
export const READ_ONLY_MESSAGE =
  "Your account is read-only until billing is sorted out. You can still look at and export everything. The owner can fix it in Billing.";

/**
 * For office API routes that change things: refuses while the company is read-only (unpaid past the grace
 * period, or cancelled). Forms go to the Billing page; scripts get an error message.
 */
export function readOnlyBlock(request: Request, user: { readOnly: boolean }): NextResponse | null {
  if (!user.readOnly) return null;
  const accept = request.headers.get("accept") ?? "";
  const type = request.headers.get("content-type") ?? "";
  if (accept.includes("application/json") || type.includes("application/json")) {
    return NextResponse.json({ error: READ_ONLY_MESSAGE }, { status: 402 });
  }
  return NextResponse.redirect(new URL("/settings/billing?locked=1", request.url), 303);
}

/** For crew API routes: a signed-in crew member inside their crew's division. */
export async function currentCrewUser(): Promise<WorkingUser | null> {
  const user = await currentUser();
  return isWorking(user) && user.role === "crew" ? user : null;
}

/** For crew screens: crew only; office people go to the office app. */
export async function requireCrew(): Promise<WorkingUser> {
  const user = await requireSignedIn();
  if (user.role !== "crew") redirect("/");
  if (!isWorking(user)) redirect("/login?crew=1");
  return user;
}

/** For pages that need a signed-in person, before a division is picked (the picker itself). */
export async function requireSignedIn(): Promise<SessionUser> {
  const user = await currentUser();
  if (user === null) redirect("/login");
  return user;
}

/** For every working screen: signed in and inside a division, or sent to log in / pick one. */
export async function requireUser(): Promise<WorkingUser> {
  const user = await requireSignedIn();
  if (user.role === "crew") redirect("/crew");
  if (isWorking(user)) return user;
  if (user.divisions.length === 0) redirect("/divisions?none=1");
  // Skip the picker when there's only one side, or go back to the side used last time.
  const last = (await cookies()).get(LAST_DIVISION_COOKIE)?.value;
  const pick =
    user.divisions.length === 1
      ? user.divisions[0]?.division
      : user.divisions.find((d) => d.division === last)?.division;
  if (pick === undefined) redirect("/divisions");
  await setSessionDivision(db(), user, pick);
  return { ...user, division: pick };
}

/** Remembers the side (Roofing or Restoration) last worked in, so sign-in goes straight there. */
export const LAST_DIVISION_COOKIE = "last_division";
export const LAST_DIVISION_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: "lax" as const,
  path: "/",
  maxAge: 60 * 60 * 24 * 365,
};

/**
 * The only way screens read or write division data: one transaction limited to the
 * signed-in company AND the division the person is working in.
 */
export function inDivision<T>(user: WorkingUser, fn: (tx: TenantTx) => Promise<T>): Promise<T> {
  return db().withTenant(user.tenantId, fn, { division: user.division });
}

/** The company's look: name, colors, and its logo's address (null until one is uploaded). */
export type CompanyBranding = Branding & { logoUrl: string | null };

export async function tenantBranding(tenantId: string): Promise<CompanyBranding> {
  const row = await db().withTenant(tenantId, (tx) =>
    tx.one<{
      company_name: string;
      tagline: string;
      primary_color: string;
      secondary_color: string;
      logo_version: string | null;
    }>(
      `SELECT company_name, tagline, primary_color, secondary_color,
              CASE WHEN logo IS NULL THEN NULL ELSE extract(epoch FROM logo_updated_at)::bigint::text END AS logo_version
         FROM tenant_settings`,
    ),
  );
  const branding = resolveBranding(
    row
      ? {
          companyName: row.company_name,
          tagline: row.tagline,
          primaryColor: row.primary_color,
          secondaryColor: row.secondary_color,
        }
      : null,
  );
  return { ...branding, logoUrl: row?.logo_version ? `/api/logo/${tenantId}?v=${row.logo_version}` : null };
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

/** People who can be the salesperson on a job in this division: active office roles with access to it. */
export async function salesPeople(user: WorkingUser): Promise<{ id: string; name: string }[]> {
  return inDivision(user, (tx) =>
    tx.query<{ id: string; name: string }>(
      `SELECT u.id, u.name FROM memberships m
         JOIN users u ON u.id = m.user_id
         JOIN membership_divisions md ON md.tenant_id = m.tenant_id AND md.user_id = m.user_id
        WHERE m.role IN ('owner', 'manager', 'sales') AND m.status = 'active'
          AND md.division = app.current_division()
        ORDER BY u.name`,
    ),
  );
}

/** A message safe to show: our own plain-words errors pass through, database errors don't. */
export function friendlyError(e: unknown, fallback: string): string {
  if (e instanceof Error && !("code" in e)) return e.message.slice(0, 300);
  return fallback;
}

/** A same-site path to go to after an action; anything else falls back to home. */
export function safeNext(raw: unknown): string {
  const value = typeof raw === "string" ? raw : "";
  return value.startsWith("/") && !value.startsWith("//") && !value.startsWith("/\\") ? value.slice(0, 300) : "/";
}

/** The app's own address for links in messages: APP_URL when set, else where this request came in. */
export function appUrl(request: Request): string {
  const configured = process.env.APP_URL?.trim();
  if (configured && /^https?:\/\//.test(configured)) return configured.replace(/\/$/, "");
  return new URL(request.url).origin;
}

/** The app's own address while rendering a page (for links shown to copy). */
export async function pageOrigin(): Promise<string> {
  const configured = process.env.APP_URL?.trim();
  if (configured && /^https?:\/\//.test(configured)) return configured.replace(/\/$/, "");
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

/**
 * Branding for the sign-in page. A company's own link (/login?c=their-slug) shows their logo and
 * colors; a site that serves a single company shows that company's. Otherwise the plain look.
 */
export async function loginBranding(
  slug: string | undefined,
): Promise<{ slug: string; branding: CompanyBranding } | null> {
  const wanted = slug && /^[a-z0-9-]{1,48}$/.test(slug) ? slug : null;
  if (!wanted && !SINGLE_COMPANY_SITE) return null;
  const row = await db().platform((tx) =>
    wanted
      ? tx.one<{ id: string; slug: string }>("SELECT id, slug FROM tenants WHERE slug = $1 AND status = 'active'", [
          wanted,
        ])
      : tx.one<{ id: string; slug: string }>(
          `SELECT id, slug FROM tenants WHERE status = 'active' AND NOT is_demo
            AND (SELECT count(*) FROM tenants WHERE status = 'active' AND NOT is_demo) = 1`,
        ),
  );
  if (row === null) return null;
  return { slug: row.slug, branding: await tenantBranding(row.id) };
}
