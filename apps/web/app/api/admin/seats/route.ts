import { NextResponse } from "next/server";
import { setSeatLimit } from "@reroof/db";
import { UUID } from "@/lib/jobs";
import { currentWorkingUser, db, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

/** Platform staff change how many office logins a company's plan allows. */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null || !user.isPlatformAdmin) return new NextResponse("Not found", { status: 404 });
  const form = await request.formData();
  const tenantId = String(form.get("tenant") ?? "");
  if (!UUID.test(tenantId)) return new NextResponse("Bad request", { status: 400 });
  const raw = String(form.get("seats") ?? "").trim();
  const problem = await setSeatLimit(db(), { tenantId, seats: /^\d{1,5}$/.test(raw) ? Number(raw) : NaN });
  const back = new URL("/admin", request.url);
  if (problem) back.searchParams.set("e", JSON.stringify([problem]));
  else back.searchParams.set("m", "seats");
  return NextResponse.redirect(back, 303);
}
