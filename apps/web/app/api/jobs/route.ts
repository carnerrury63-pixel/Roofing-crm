import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { createLead, parseLeadForm, type LeadFields } from "@reroof/db";
import { currentUser, db, sameOrigin, salesPeople } from "@/lib/server";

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
  const user = await currentUser();
  if (user === null) return NextResponse.redirect(new URL("/login", request.url), 303);
  if (!can(user.role, "jobs.edit")) return new NextResponse("Forbidden", { status: 403 });

  const form = await request.formData();
  const raw: Partial<LeadFields> = {};
  for (const k of KEYS) raw[k] = String(form.get(k) ?? "").slice(0, 400);

  const reps = await salesPeople(user.tenantId);
  const parsed = parseLeadForm(raw, { repIds: reps.map((r) => r.id) });
  if (!parsed.ok) {
    const back = new URL("/jobs/new", request.url);
    back.searchParams.set("e", JSON.stringify(parsed.errors));
    back.searchParams.set("v", JSON.stringify(raw));
    return NextResponse.redirect(back, 303);
  }
  // Someone who only sees their own jobs always owns the leads they add, or they'd lose them.
  const lead = can(user.role, "jobs.view_all") ? parsed.lead : { ...parsed.lead, salesRepId: user.userId };
  const { jobId } = await db().withTenant(user.tenantId, (tx) => createLead(tx, { ...lead, actorUserId: user.userId }));
  return NextResponse.redirect(new URL(`/jobs/${jobId}?created=1`, request.url), 303);
}
