import { addWorkDays, setWorkDayStatus } from "@reroof/db";
import { UUID } from "@/lib/jobs";
import { fields, restorationJobForm } from "@/lib/restoration-route";

export const dynamic = "force-dynamic";

/** Adds days to a Restoration job's work schedule, marks a day done, or removes it. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return restorationJobForm(request, params, "schedule.manage", async ({ tx, user, jobId, form, today }) => {
    const f = fields(form);
    if (f.action === "add") {
      const problems = await addWorkDays(tx, jobId, f, { today, actorUserId: user.userId });
      return { problems, ok: "days_added", anchor: "schedule" };
    }
    if ((f.action === "done" || f.action === "remove") && UUID.test(f.dayId ?? "")) {
      await setWorkDayStatus(tx, {
        jobId,
        workDayId: f.dayId ?? "",
        status: f.action === "done" ? "done" : "cancelled",
        actorUserId: user.userId,
      });
      return { ok: f.action === "done" ? "day_done" : "day_removed", anchor: "schedule" };
    }
    return { problems: ["Unknown action."], anchor: "schedule" };
  });
}
