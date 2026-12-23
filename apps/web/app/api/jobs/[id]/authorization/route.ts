import { saveWorkAuthorization } from "@reroof/db";
import { fields, restorationJobForm } from "@/lib/restoration-route";

export const dynamic = "force-dynamic";

/** Records the homeowner's signed work authorization and the contract price. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return restorationJobForm(request, params, "quotes.create", async ({ tx, user, jobId, form, today }) => {
    const f = fields(form);
    const problems = await saveWorkAuthorization(
      tx,
      jobId,
      { signedOn: f.signedOn, price: f.price },
      {
        today,
        actorUserId: user.userId,
      },
    );
    return { problems, ok: "authorization_saved", anchor: "authorization" };
  });
}
