import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { currentMailbox, disconnectMailbox, queueTestEmail } from "@reroof/db";
import { sendCompanyEmail } from "@/lib/mail-send";
import { currentWorkingUser, inDivision, readOnlyBlock, sameOrigin, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";

/** Disconnect the mailbox, or send a test email to it. Owner only. */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/login", request.url), 303);
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (!can(user.role, "settings.manage")) return new NextResponse("Forbidden", { status: 403 });
  const f = await request.formData();
  const action = String(f.get("action") ?? "");
  const back = new URL("/settings/email", request.url);
  if (action === "disconnect") {
    await inDivision(user, (tx) => disconnectMailbox(tx, user.userId));
    back.searchParams.set("m", "disconnected");
  } else if (action === "test") {
    const branding = await tenantBranding(user.tenantId);
    const id = await inDivision(user, async (tx) => {
      const box = await currentMailbox(tx);
      return box ? queueTestEmail(tx, box.email, branding.companyName, user.userId) : null;
    });
    if (!id) back.searchParams.set("e", "none");
    else {
      const r = await sendCompanyEmail(user.tenantId, user.division, { ids: [id] });
      if (r.sent) back.searchParams.set("m", "test");
      else back.searchParams.set("problem", r.problem ?? "The test didn't send.");
    }
  }
  return NextResponse.redirect(back, 303);
}
