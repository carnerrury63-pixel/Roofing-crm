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
  if (!email || !password) return back(request, "e=missing");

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
    return back(request, `e=${result.reason}`);
  }
  const response = NextResponse.redirect(new URL("/", request.url), 303);
  response.cookies.set(SESSION_COOKIE, result.token, cookieOptions(result.expiresAt));
  return response;
}
