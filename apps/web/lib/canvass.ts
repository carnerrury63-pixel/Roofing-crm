import "server-only";
import { NextResponse } from "next/server";
import { can, type SessionUser } from "@reroof/auth";
import type { Fetch } from "@reroof/roof";
import { redirect } from "next/navigation";
import { canvassOpenTo } from "@/lib/product";
import { requireUser, type WorkingUser } from "@/lib/server";

/** For canvassing screens: signed in, allowed to knock, and the company has it turned on. */
export async function requireCanvasser(): Promise<WorkingUser> {
  const user = await requireUser();
  if (!canvassOpenTo(user)) redirect("/");
  return user;
}

export const seesAllJobs = (user: SessionUser) => can(user.role, "jobs.view_all");

export const notFound = () => NextResponse.json({ error: "Not found" }, { status: 404 });
export const badRequest = (error: string, status = 400) => NextResponse.json({ error }, { status });

/** Reads a small JSON body, or null when it's missing, too big or not JSON. */
export async function smallJson(request: Request, most = 200_000): Promise<Record<string, unknown> | null> {
  const raw = await request.text().catch(() => "");
  if (!raw || raw.length > most) return null;
  try {
    const v: unknown = JSON.parse(raw);
    return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Calls to the government map services. Tests point it at a stand-in on this computer; it can't be set to anything else. */
export const mapFetch: Fetch = (url, init) => {
  const stand = process.env.CANVASS_MAP_STANDIN;
  return stand && /^http:\/\/127\.0\.0\.1:\d+$/.test(stand)
    ? fetch(`${stand}/?u=${encodeURIComponent(url)}`, init)
    : fetch(url, init);
};
