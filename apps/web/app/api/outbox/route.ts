import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { decideOutbox, recheckOutbox } from "@reroof/db";
import { UUID } from "@/lib/jobs";
import { currentWorkingUser, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/", request.url), 303);
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (!can(user.role, "outbox.approve")) return new NextResponse("Forbidden", { status: 403 });
  const form = await request.formData();
  const back = String(form.get("back") ?? "/outbox");
  const target = back.startsWith("/") && !back.startsWith("//") ? back : "/outbox";
  const url = new URL(target, request.url);
  if (form.get("decision") === "recheck") {
    const n = await inDivision(user, (tx) => recheckOutbox(tx, user.userId));
    url.searchParams.set("m", "recheck");
    url.searchParams.set("n", String(n));
    return NextResponse.redirect(url, 303);
  }
  const id = String(form.get("id") ?? "");
  const raw = form.get("decision");
  const decision = raw === "approve" ? "approve" : raw === "retry" ? "retry" : "cancel";
  if (!UUID.test(id)) return new NextResponse("Bad request", { status: 400 });
  const changed = await inDivision(user, (tx) => decideOutbox(tx, { id, decision, actorUserId: user.userId }));
  url.searchParams.set("m", changed ? decision : "unchanged");
  return NextResponse.redirect(url, 303);
}
