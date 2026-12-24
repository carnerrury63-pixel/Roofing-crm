import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { leadFromDoor, type DoorLeadInput } from "@reroof/db";
import { badRequest, notFound, seesAllJobs, smallJson } from "@/lib/canvass";
import { canvassOpenTo } from "@/lib/product";
import { currentWorkingUser, db, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

/** Turns a door into a lead, with an inspection or appointment booked if asked. */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return badRequest("Forbidden", 403);
  const user = await currentWorkingUser();
  if (user === null) return badRequest("Sign in again first.", 401);
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (!canvassOpenTo(user) || !can(user.role, "jobs.edit")) return notFound();
  const body = await smallJson(request, 20_000);
  const visit = body?.visit;
  if (!body || typeof visit !== "object" || visit === null) return badRequest("Bad request");
  const text = (k: string) => String(body[k] ?? "").slice(0, 400);
  const b = body.book as Record<string, unknown> | null | undefined;
  const result = await leadFromDoor(
    db(),
    { tenantId: user.tenantId, userId: user.userId, division: user.division, canSeeAll: seesAllJobs(user) },
    {
      visit: visit as DoorLeadInput["visit"],
      name: text("name"),
      phone: text("phone"),
      email: text("email"),
      city: text("city"),
      state: text("state"),
      zip: text("zip"),
      track: text("track"),
      book: b
        ? {
            kind: String(b.kind),
            date: String(b.date),
            start: String(b.start),
            minutes: Number(b.minutes),
            allowOverlap: b.allowOverlap === true,
          }
        : null,
    },
  );
  return NextResponse.json(result, { status: result.ok ? 200 : 422 });
}
