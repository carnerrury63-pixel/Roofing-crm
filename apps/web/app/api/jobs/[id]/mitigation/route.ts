import { saveMitigation } from "@reroof/db";
import { fields, restorationJobForm } from "@/lib/restoration-route";

export const dynamic = "force-dynamic";

/** Saves who did the dry-out on a Restoration job. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return restorationJobForm(request, params, "jobs.edit", async ({ tx, user, jobId, form, today }) => {
    const problems = await saveMitigation(tx, jobId, fields(form), { today, actorUserId: user.userId });
    return { problems, ok: "mitigation_saved", anchor: "mitigation" };
  });
}
