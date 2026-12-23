import { NextResponse } from "next/server";
import { signInWithPassword } from "@reroof/auth";
import { cookieOptions, db, sameOrigin, SESSION_COOKIE } from "@/lib/server";

export const dynamic = "force-dynamic";

function back(request: Request, query: string) {
  return NextResponse.redirect(new URL(`/login?${query}`, request.url), 303);
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const form = await request.formData();
  const email = String(form.get("email") ?? "").slice(0, 320);
  const password = String(form.get("password") ?? "").slice(0, 200);
  const tenant = String(form.get("tenant") ?? "").trim();
  // Signing in from a company's own link keeps its branding on the way back.
  const keep = String(form.get("c") ?? "").trim();
  const c = /^[a-z0-9-]{1,48}$/.test(keep) ? `&c=${keep}` : "";
  if (!email || !password) return back(request, `e=missing${c}`);

  const result = await signInWithPassword(db(), {
    email,
    password,
    ...(tenant ? { tenantSlug: tenant } : {}),
    userAgent: request.headers.get("user-agent") ?? "",
  });
  if (!result.ok) {
    if (result.reason === "choose_tenant") {
      const slugs = result.tenants.map((t) => `${encodeURIComponent(t.slug)}~${encodeURIComponent(t.companyName)}`);
      return back(request, `e=choose&t=${slugs.join(",")}`);
    }
    return back(request, `e=${result.reason}${c}`);
  }
  // Home sends anyone without a Home page (production, crew) on to their own first screen.
  const response = NextResponse.redirect(new URL("/home", request.url), 303);
  response.cookies.set(SESSION_COOKIE, result.token, cookieOptions(result.expiresAt));
  return response;
}
