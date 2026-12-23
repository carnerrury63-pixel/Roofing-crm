import { NextResponse } from "next/server";
import { setFeature } from "@reroof/db";
import { UUID } from "@/lib/jobs";
import { currentWorkingUser, db, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

/** Platform staff turn a feature in testing on or off for one company. */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null || !user.isPlatformAdmin) return new NextResponse("Not found", { status: 404 });
  const form = await request.formData();
  const tenantId = String(form.get("tenant") ?? "");
  if (!UUID.test(tenantId)) return new NextResponse("Bad request", { status: 400 });
  const problem = await setFeature(
    db(),
    { tenantId, feature: String(form.get("feature") ?? ""), on: form.get("on") === "1" },
    user.userId,
  );
  const back = new URL("/admin?tab=companies", request.url);
  if (problem) back.searchParams.set("e", JSON.stringify([problem]));
  else back.searchParams.set("m", "feature");
  return NextResponse.redirect(back, 303);
}
