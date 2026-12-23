import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { addMeasurement, parseMeasurementForm, type MeasurementFields } from "@reroof/db";
import { mayOpenJob } from "@/lib/jobs";
import { catchUpStage } from "@/lib/move";
import { appUrl, currentWorkingUser, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

const KEYS: (keyof MeasurementFields)[] = [
  "squares",
  "pitch",
  "eave",
  "rake",
  "ridge",
  "hip",
  "valley",
  "penetrations",
  "layers",
  "decking",
  "source",
];

/** Saves a measurement typed in from a report. A new one replaces the old and needs its own check. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/", request.url), 303);
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (!can(user.role, "jobs.edit")) return new NextResponse("Forbidden", { status: 403 });
  const { id } = await params;

  const form = await request.formData();
  const raw: Partial<MeasurementFields> = {};
  for (const k of KEYS) raw[k] = String(form.get(k) ?? "").slice(0, 100);
  const parsed = parseMeasurementForm(raw);
  const back = new URL(`/jobs/${id}`, request.url);
  if (!parsed.ok) {
    back.searchParams.set("me", JSON.stringify(parsed.errors));
    back.searchParams.set("mv", JSON.stringify(raw));
    back.hash = "measurement";
    return NextResponse.redirect(back, 303);
  }
  const saved = await inDivision(user, async (tx) => {
    if (!(await mayOpenJob(tx, { userId: user.userId, canSeeAll: can(user.role, "jobs.view_all") }, id))) return false;
    await addMeasurement(tx, { jobId: id, measurement: parsed.measurement, actorUserId: user.userId });
    await catchUpStage(tx, user, { jobId: id, appUrl: appUrl(request) });
    return true;
  });
  if (!saved) return new NextResponse("Not found", { status: 404 });
  back.searchParams.set("m", "measured");
  back.hash = "measurement";
  return NextResponse.redirect(back, 303);
}
