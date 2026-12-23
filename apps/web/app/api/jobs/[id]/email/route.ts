import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { currentAgreement, queueHomeownerEmail } from "@reroof/db";
import { mayOpenJob, UUID } from "@/lib/jobs";
import { sendCompanyEmail } from "@/lib/mail-send";
import { currentWorkingUser, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Emails the homeowner the quote or the agreement, from the company's connected mailbox, right now. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/login", request.url), 303);
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (!can(user.role, "prices.view")) return new NextResponse("Forbidden", { status: 403 });
  const { id } = await params;
  if (!UUID.test(id)) return new NextResponse("Not found", { status: 404 });
  const f = await request.formData();
  const what = String(f.get("what") ?? "");
  if (what !== "quote" && what !== "contract") return new NextResponse("Bad request", { status: 400 });
  const queued = await inDivision(user, async (tx) => {
    if (!(await mayOpenJob(tx, { userId: user.userId, canSeeAll: can(user.role, "jobs.view_all") }, id))) return null;
    let attachment: { kind: "agreement" | "quote"; id: string };
    if (what === "contract") {
      const a = await currentAgreement(tx, id);
      if (!a || a.voidedAt) return { problem: "Write up the agreement first." };
      attachment = { kind: "agreement", id: a.id };
    } else {
      const q = await tx.one<{ id: string }>(
        "SELECT id FROM quotes WHERE job_id = $1 ORDER BY created_at DESC LIMIT 1",
        [id],
      );
      if (!q) return { problem: "Build the quote first." };
      attachment = { kind: "quote", id: q.id };
    }
    return queueHomeownerEmail(tx, {
      jobId: id,
      kind: what === "quote" ? "homeowner_quote" : "homeowner_contract",
      subject: String(f.get("subject") ?? ""),
      body: String(f.get("body") ?? ""),
      toAddress: String(f.get("to") ?? ""),
      attachments: [attachment],
      userId: user.userId,
    });
  });
  if (queued === null) return new NextResponse("Not found", { status: 404 });
  const back = new URL(`/jobs/${id}`, request.url);
  back.hash = what === "quote" ? "quote" : "agreement";
  if ("problem" in queued) {
    back.searchParams.set("me", queued.problem);
    return NextResponse.redirect(back, 303);
  }
  const r = await sendCompanyEmail(user.tenantId, user.division, { ids: [queued.id] });
  if (r.sent) back.searchParams.set("mm", what === "quote" ? "Quote emailed." : "Agreement emailed.");
  else back.searchParams.set("me", `Saved in the Outbox but not sent yet: ${r.problem ?? "it will try again."}`);
  return NextResponse.redirect(back, 303);
}
