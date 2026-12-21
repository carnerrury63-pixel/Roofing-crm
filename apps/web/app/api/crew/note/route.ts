import { NextResponse } from "next/server";
import { addFieldNote, crewCanOpen, type FieldNote } from "@reroof/db";
import { UUID } from "@/lib/jobs";
import { currentCrewUser, inDivision, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

const KINDS = new Set<FieldNote["kind"]>(["note", "decking", "extra_sheets", "other"]);

export async function POST(request: Request) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentCrewUser();
  if (user === null) return NextResponse.redirect(new URL("/login", request.url), 303);
  const f = await request.formData();
  const jobId = String(f.get("job") ?? "");
  const kind = String(f.get("kind") ?? "") as FieldNote["kind"];
  if (!UUID.test(jobId) || !KINDS.has(kind)) return new NextResponse("Bad request", { status: 400 });
  const problem = await inDivision(user, async (tx) => {
    if (!(await crewCanOpen(tx, user.userId, jobId))) return "missing" as const;
    return addFieldNote(tx, {
      jobId,
      kind,
      sheets: String(f.get("sheets") ?? "").slice(0, 6),
      body: String(f.get("body") ?? "").slice(0, 1000),
      userId: user.userId,
    });
  });
  if (problem === "missing") return new NextResponse("Not found", { status: 404 });
  const back = new URL(`/crew/jobs/${jobId}`, request.url);
  if (problem === "sheets") back.searchParams.set("e", "issues.needSheets");
  else if (problem === "body") back.searchParams.set("e", "notes.needText");
  else back.searchParams.set("m", "issues.sent");
  return NextResponse.redirect(back, 303);
}
