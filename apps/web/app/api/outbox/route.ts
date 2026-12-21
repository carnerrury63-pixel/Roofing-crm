import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { decideOutbox } from "@reroof/db";
import { UUID } from "@/lib/jobs";
import { currentUser, db, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentUser();
  if (user === null) return NextResponse.redirect(new URL("/login", request.url), 303);
  if (!can(user.role, "outbox.approve")) return new NextResponse("Forbidden", { status: 403 });
  const form = await request.formData();
  const id = String(form.get("id") ?? "");
  const decision = form.get("decision") === "approve" ? "approve" : "cancel";
  if (!UUID.test(id)) return new NextResponse("Bad request", { status: 400 });
  const changed = await db().withTenant(user.tenantId, (tx) =>
    decideOutbox(tx, { id, decision, actorUserId: user.userId }),
  );
  const back = String(form.get("back") ?? "/outbox");
  const target = back.startsWith("/") && !back.startsWith("//") ? back : "/outbox";
  const url = new URL(target, request.url);
  url.searchParams.set("m", changed ? decision : "unchanged");
  return NextResponse.redirect(url, 303);
}
