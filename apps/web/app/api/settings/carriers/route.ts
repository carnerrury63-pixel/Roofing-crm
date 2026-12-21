import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { retireCarrier, saveCarrier } from "@reroof/db";
import { UUID } from "@/lib/jobs";
import { currentWorkingUser, inDivision, safeNext, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/login", request.url), 303);
  if (!can(user.role, "settings.manage")) return new NextResponse("Forbidden", { status: 403 });
  const f = await request.formData();
  const id = String(f.get("id") ?? "");
  const next = f.get("next") ? safeNext(f.get("next")) : "/settings/carriers";
  const back = (q: Record<string, string>) => {
    const url = new URL(next, request.url);
    for (const [k, v] of Object.entries(q)) url.searchParams.set(k, v);
    return NextResponse.redirect(url, 303);
  };
  if (f.get("action") === "retire") {
    if (UUID.test(id)) await inDivision(user, (tx) => retireCarrier(tx, id));
    return back({});
  }
  const r = await inDivision(user, (tx) =>
    saveCarrier(tx, {
      ...(UUID.test(id) ? { id } : {}),
      name: String(f.get("name") ?? "").slice(0, 100),
      claimsEmail: String(f.get("email") ?? "").slice(0, 320),
    }),
  );
  return r.ok ? back({ m: "saved" }) : back({ e: JSON.stringify(r.problems) });
}
