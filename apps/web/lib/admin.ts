import { NextResponse } from "next/server";
import { currentWorkingUser, sameOrigin } from "@/lib/server";

/** Platform staff only. Anyone else gets a plain "not found", so the admin area doesn't show it exists. */
export async function platformAdmin(request: Request) {
  if (!sameOrigin(request)) return { error: new NextResponse("Forbidden", { status: 403 }), user: null };
  const user = await currentWorkingUser();
  if (user === null || !user.isPlatformAdmin)
    return { error: new NextResponse("Not found", { status: 404 }), user: null };
  return { error: null, user };
}

/** "$1,234.50" or "1234" to cents; blank to null. */
export function dollars(v: FormDataEntryValue | null): number | null | "bad" {
  const t = String(v ?? "").replace(/[$,\s]/g, "");
  if (t === "") return null;
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return "bad";
  return Math.round(Number(t) * 100);
}

export function back(request: Request, tab: string, params: Record<string, string>) {
  const url = new URL("/admin", request.url);
  url.searchParams.set("tab", tab);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return NextResponse.redirect(url, 303);
}
