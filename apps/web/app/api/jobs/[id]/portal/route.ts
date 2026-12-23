import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { createPortalLink, getProfile, queueHomeownerEmail, revokePortalLink } from "@reroof/db";
import { mayOpenJob, UUID } from "@/lib/jobs";
import { sendCompanyEmail } from "@/lib/mail-send";
import { currentWorkingUser, inDivision, pageOrigin, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

/** Make a homeowner portal link (answered once), email one to the homeowner, or turn one off. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "Not allowed." }, { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.json({ error: "Sign in again." }, { status: 401 });
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (!can(user.role, "jobs.edit") || !can(user.role, "prices.view")) {
    return NextResponse.json({ error: "Not allowed." }, { status: 403 });
  }
  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: "That job wasn't found." }, { status: 404 });
  const f = await request.formData();
  const action = String(f.get("action") ?? "");
  const origin = await pageOrigin();
  const out = await inDivision(user, async (tx) => {
    if (!(await mayOpenJob(tx, { userId: user.userId, canSeeAll: can(user.role, "jobs.view_all") }, id))) {
      return { problem: "That job wasn't found." };
    }
    if (action === "off") {
      const linkId = String(f.get("link") ?? "");
      if (!UUID.test(linkId)) return { problem: "That link wasn't found." };
      const p = await revokePortalLink(tx, id, linkId, user.userId);
      return p ? { problem: p } : { done: "off" as const };
    }
    if (action !== "make" && action !== "email") return { problem: "Unknown action." };
    const made = await createPortalLink(tx, { jobId: id, userId: user.userId });
    if ("problem" in made) return made;
    const link = `${origin}/h/${made.token}`;
    if (action === "make") return { link };
    const job = await tx.one<{ name: string; rep: string | null }>(
      "SELECT c.name, u.name AS rep FROM jobs j JOIN customers c ON c.id = j.customer_id LEFT JOIN users u ON u.id = j.sales_rep_id WHERE j.id = $1",
      [id],
    );
    const profile = await getProfile(tx);
    const first = job?.name.split(/\s+/)[0] ?? "there";
    const queued = await queueHomeownerEmail(tx, {
      jobId: id,
      kind: "homeowner_portal",
      subject: `Your roofing project with ${profile.companyName}`,
      body: [
        `Hi ${first},`,
        "",
        "Here's your own page for your roofing project. You can see your options, sign your agreement and documents, check your install date and see your invoice, all in one place:",
        "",
        link,
        "",
        "The link is private to you, so please don't forward it.",
        "",
        [job?.rep, profile.companyName, [profile.phone, profile.email].filter(Boolean).join(" · ")]
          .filter(Boolean)
          .join("\n"),
      ].join("\n"),
      toAddress: String(f.get("to") ?? ""),
      attachments: [],
      userId: user.userId,
    });
    if ("problem" in queued) return queued;
    return { emailId: queued.id, link };
  });
  const json = (request.headers.get("accept") ?? "").includes("application/json");
  if ("problem" in out) {
    if (json) return NextResponse.json({ error: out.problem }, { status: 400 });
    return back(request, id, { pe: out.problem ?? "Something went wrong." });
  }
  if ("link" in out && !("emailId" in out)) return NextResponse.json({ ok: true, link: out.link });
  if ("emailId" in out && typeof out.emailId === "string") {
    const r = await sendCompanyEmail(user.tenantId, user.division, { ids: [out.emailId] });
    const notSent = `Saved in the Outbox but not sent yet: ${r.problem ?? "it will try again."}`;
    if (json) return NextResponse.json(r.sent ? { ok: true } : { error: notSent }, { status: r.sent ? 200 : 400 });
    return back(request, id, r.sent ? { pm: "Portal link emailed to the homeowner." } : { pe: notSent });
  }
  if (json) return NextResponse.json({ ok: true });
  return back(request, id, { pm: "Link turned off." });
}

function back(request: Request, id: string, q: Record<string, string>) {
  const url = new URL(`/jobs/${id}`, request.url);
  for (const [k, v] of Object.entries(q)) url.searchParams.set(k, v.slice(0, 250));
  url.hash = "portal";
  return NextResponse.redirect(url, 303);
}
