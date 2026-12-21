import { NextResponse } from "next/server";
import { addJobPhoto, crewCanOpen, isCrewStep, PHOTO_MAX_BYTES } from "@reroof/db";
import { UUID } from "@/lib/jobs";
import { currentCrewUser, inDivision, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const user = await currentCrewUser();
  if (user === null) return NextResponse.json({ error: "signin" }, { status: 401 });
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > PHOTO_MAX_BYTES + 64 * 1024) return NextResponse.json({ error: "large" }, { status: 413 });
  const f = await request.formData();
  const jobId = String(f.get("job") ?? "");
  const rawStep = f.get("step");
  const photo = f.get("photo");
  if (!UUID.test(jobId) || !(photo instanceof Blob)) return NextResponse.json({ error: "bad" }, { status: 400 });
  const bytes = new Uint8Array(await photo.arrayBuffer());
  const thumbFile = f.get("thumb");
  const thumb = thumbFile instanceof Blob ? new Uint8Array(await thumbFile.arrayBuffer()) : null;
  const problem = await inDivision(user, async (tx) => {
    if (!(await crewCanOpen(tx, user.userId, jobId))) return "missing" as const;
    return addJobPhoto(tx, {
      jobId,
      step: isCrewStep(rawStep) ? rawStep : null,
      caption: "",
      bytes,
      thumb,
      userId: user.userId,
    });
  });
  if (problem === "missing") return NextResponse.json({ error: "missing" }, { status: 404 });
  if (problem !== null) return NextResponse.json({ error: problem }, { status: 400 });
  return NextResponse.json({ ok: true });
}
