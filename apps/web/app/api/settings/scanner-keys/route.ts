import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { revokeScannerKey } from "@reroof/db";
import { currentWorkingUser, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Turns a scanner key off. */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/", request.url), 303);
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (!can(user.role, "settings.manage") || user.division !== "restoration") {
    return new NextResponse("Forbidden", { status: 403 });
  }
  const keyId = String((await request.formData()).get("revoke") ?? "");
  if (!UUID.test(keyId)) return new NextResponse("Not found", { status: 404 });
  await inDivision(user, (tx) => revokeScannerKey(tx, { keyId, actorUserId: user.userId })).catch(() => undefined);
  return NextResponse.redirect(new URL("/settings/scanner?m=revoked", request.url), 303);
}
