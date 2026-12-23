import { NextResponse } from "next/server";
import { usePasswordSetupLink } from "@reroof/auth";
import { db, sameOrigin } from "@/lib/server";
import { applyThemeChoice } from "@/lib/theme-choice";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const form = await request.formData();
  const token = String(form.get("token") ?? "");
  const password = String(form.get("password") ?? "");
  const confirm = String(form.get("confirm") ?? "");
  const back = (e: string) =>
    NextResponse.redirect(new URL(`/setup/${encodeURIComponent(token)}?e=${e}`, request.url), 303);
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return back("expired");
  if (password !== confirm) return back("mismatch");

  const result = await usePasswordSetupLink(db(), { token, password });
  if (!result.ok) return back(result.reason);
  return applyThemeChoice(NextResponse.redirect(new URL("/login?set=1", request.url), 303), form.get("theme"));
}
