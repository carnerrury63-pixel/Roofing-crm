import { after, NextResponse } from "next/server";
import { fillMapPoints } from "@/lib/map-points";
import { can } from "@reroof/auth";
import { createLead, parseLeadForm, type LeadFields } from "@reroof/db";
import { currentWorkingUser, inDivision, readOnlyBlock, salesPeople, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

const KEYS: (keyof LeadFields)[] = [
  "name",
  "phone",
  "email",
  "street",
  "city",
  "state",
  "zip",
  "track",
  "source",
  "locale",
  "rep",
];

export async function POST(request: Request) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/", request.url), 303);
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (!can(user.role, "jobs.edit")) return new NextResponse("Forbidden", { status: 403 });

  const form = await request.formData();
  const raw: Partial<LeadFields> = {};
  for (const k of KEYS) raw[k] = String(form.get(k) ?? "").slice(0, 400);

  const reps = await salesPeople(user);
  const parsed = parseLeadForm(raw, { repIds: reps.map((r) => r.id) });
  if (!parsed.ok) {
    const back = new URL("/jobs/new", request.url);
    back.searchParams.set("e", JSON.stringify(parsed.errors));
    back.searchParams.set("v", JSON.stringify(raw));
    return NextResponse.redirect(back, 303);
  }
  // Someone who only sees their own jobs always owns the leads they add, or they'd lose them.
  const lead = can(user.role, "jobs.view_all") ? parsed.lead : { ...parsed.lead, salesRepId: user.userId };
  // Who found the lead (for commission plans): the company, or the salesperson themselves.
  const origin = form.get("origin") === "self" ? "self" : "company";
  const { jobId } = await inDivision(user, async (tx) => {
    const made = await createLead(tx, { ...lead, actorUserId: user.userId });
    if (origin === "self") await tx.query("UPDATE jobs SET lead_origin = 'self' WHERE id = $1", [made.jobId]);
    return made;
  });
  // Look up the new address's map point (for Weather and maps) once the page is on its way.
  after(() => fillMapPoints({ tenantId: user.tenantId, limit: 3 }).catch(() => undefined));
  return NextResponse.redirect(new URL(`/jobs/${jobId}?created=1`, request.url), 303);
}
