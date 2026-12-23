import { NextResponse } from "next/server";
import { saveAppointment, setAppointmentStatus } from "@reroof/db";
import { appointmentAllowed } from "@/lib/appointments";
import { UUID } from "@/lib/jobs";
import { currentWorkingUser, inDivision, readOnlyBlock, safeNext, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

/** Books, changes, or marks an appointment (done, no-show, cancelled). */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/login", request.url), 303);
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  const f = await request.formData();
  const text = (k: string, max = 200) => String(f.get(k) ?? "").slice(0, max);
  const back = new URL(safeNext(f.get("back") ?? "/appointments"), request.url);
  const fail = (problems: string[]) => {
    const to = new URL(safeNext(f.get("again") ?? f.get("back") ?? "/appointments"), request.url);
    to.searchParams.set("e", JSON.stringify(problems));
    return NextResponse.redirect(to, 303);
  };

  const id = text("id", 40);
  if (f.get("action") === "status") {
    if (!UUID.test(id)) return fail(["That appointment wasn't found."]);
    const problem = await inDivision(user, async (tx) => {
      const appt = await tx.one<{ user_id: string; job_id: string | null }>(
        "SELECT user_id, job_id FROM appointments WHERE id = $1",
        [id],
      );
      if (!appt) return "That appointment wasn't found.";
      const denied = await appointmentAllowed(tx, user, { userId: appt.user_id, jobId: null, appointmentId: id });
      return denied ?? setAppointmentStatus(tx, { id, status: text("status", 20) }, user.userId);
    });
    if (problem) return fail([problem]);
    back.searchParams.set("m", "appt_" + text("status", 20));
    return NextResponse.redirect(back, 303);
  }

  const jobId = text("job", 40) || null;
  const userId = text("user", 40);
  const result = await inDivision(user, async (tx) => {
    const denied = await appointmentAllowed(tx, user, {
      userId,
      jobId,
      ...(UUID.test(id) ? { appointmentId: id } : {}),
    });
    if (denied) return { ok: false as const, problems: [denied] };
    return saveAppointment(
      tx,
      {
        ...(UUID.test(id) ? { id } : {}),
        jobId,
        userId,
        kind: text("kind", 20),
        title: text("title", 120),
        date: text("date", 10),
        start: text("start", 5),
        minutes: Number(text("minutes", 4)),
        location: text("location", 200),
        notes: text("notes", 2000),
        allowOverlap: f.get("overlap") === "on",
      },
      user.userId,
    );
  });
  if (!result.ok) return fail(result.problems);
  back.searchParams.set("m", "appt_saved");
  return NextResponse.redirect(back, 303);
}
