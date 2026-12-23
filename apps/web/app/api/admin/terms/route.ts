import { publishTerms } from "@reroof/db";
import { back, platformAdmin } from "@/lib/admin";
import { db } from "@/lib/server";

export const dynamic = "force-dynamic";

/** Platform staff publish a new version of the subscription agreement. */
export async function POST(request: Request) {
  const { error, user } = await platformAdmin(request);
  if (error) return error;
  const f = await request.formData();
  const problem = await publishTerms(
    db(),
    { title: String(f.get("title") ?? ""), body: String(f.get("body") ?? "") },
    user.userId,
  );
  return problem
    ? back(request, "agreement", { e: JSON.stringify([problem]) })
    : back(request, "agreement", { m: "terms" });
}
