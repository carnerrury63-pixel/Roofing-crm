import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { deletePhoto, isPhotoTag, setCoverPhoto, updatePhoto } from "@reroof/db";
import { mayOpenJob, UUID } from "@/lib/jobs";
import { currentWorkingUser, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

/** Retag, caption, make the front-of-house picture, or delete. Deleting needs job-edit rights. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/login", request.url), 303);
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  const { id } = await params;
  const f = await request.formData();
  const photoId = String(f.get("photo") ?? "");
  const action = String(f.get("action") ?? "");
  if (!UUID.test(id) || !UUID.test(photoId) || !can(user.role, "photos.add")) {
    return new NextResponse("Forbidden", { status: 403 });
  }
  if (action === "delete" && !can(user.role, "jobs.edit")) return new NextResponse("Forbidden", { status: 403 });
  await inDivision(user, async (tx) => {
    if (!(await mayOpenJob(tx, { userId: user.userId, canSeeAll: can(user.role, "jobs.view_all") }, id))) return;
    // The photo must belong to this job.
    const mine = await tx.one("SELECT 1 FROM job_photos WHERE id = $1 AND job_id = $2", [photoId, id]);
    if (mine === null) return;
    if (action === "save") {
      const tag = f.get("tag");
      await updatePhoto(tx, {
        id: photoId,
        tag: isPhotoTag(tag) ? tag : "progress",
        caption: String(f.get("caption") ?? "").slice(0, 200),
        actorUserId: user.userId,
      });
    } else if (action === "cover") {
      await setCoverPhoto(tx, photoId);
    } else if (action === "delete") {
      await deletePhoto(tx, photoId, user.userId);
    }
  });
  const back = String(f.get("back") ?? "");
  const url = new URL(back.startsWith("/") && !back.startsWith("//") ? back : `/jobs/${id}#photos`, request.url);
  return NextResponse.redirect(url, 303);
}
