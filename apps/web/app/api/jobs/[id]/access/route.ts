import { saveAccess } from "@reroof/db";
import { fields, restorationJobForm } from "@/lib/restoration-route";

export const dynamic = "force-dynamic";

/** Saves how the crew gets into the house. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return restorationJobForm(request, params, "jobs.edit", async ({ tx, user, jobId, form }) => {
    await saveAccess(tx, jobId, fields(form), { actorUserId: user.userId });
    return { ok: "access_saved", anchor: "access" };
  });
}
