import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { addJobPhoto, isPhotoTag, PHOTO_MAX_BYTES } from "@reroof/db";
import { mayOpenJob, UUID } from "@/lib/jobs";
import { currentWorkingUser, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

/** FieldCam upload from the office app: one photo (already shrunk on the phone) and its preview. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.json({ error: "signin" }, { status: 401 });
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (!can(user.role, "photos.add")) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: "missing" }, { status: 404 });
  if (Number(request.headers.get("content-length") ?? 0) > PHOTO_MAX_BYTES + 200 * 1024) {
    return NextResponse.json({ error: "large" }, { status: 413 });
  }
  const f = await request.formData();
  const photo = f.get("photo");
  const thumbFile = f.get("thumb");
  const tag = f.get("tag");
  if (!(photo instanceof Blob)) return NextResponse.json({ error: "bad" }, { status: 400 });
  const bytes = new Uint8Array(await photo.arrayBuffer());
  const thumb = thumbFile instanceof Blob ? new Uint8Array(await thumbFile.arrayBuffer()) : null;
  const problem = await inDivision(user, async (tx) => {
    if (!(await mayOpenJob(tx, { userId: user.userId, canSeeAll: can(user.role, "jobs.view_all") }, id))) {
      return "missing" as const;
    }
    return addJobPhoto(tx, {
      jobId: id,
      step: null,
      caption: String(f.get("caption") ?? "").slice(0, 200),
      bytes,
      thumb,
      tag: isPhotoTag(tag) ? tag : "progress",
      userId: user.userId,
    });
  });
  if (problem === "missing") return NextResponse.json({ error: "missing" }, { status: 404 });
  if (problem !== null) return NextResponse.json({ error: problem }, { status: 400 });
  return NextResponse.json({ ok: true });
}
