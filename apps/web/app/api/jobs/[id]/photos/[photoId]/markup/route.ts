import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { clearMarkup, photoMarkup, saveMarkup, PHOTO_MAX_BYTES } from "@reroof/db";
import { mayOpenJob, UUID } from "@/lib/jobs";
import { currentWorkingUser, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string; photoId: string }> };

/** The shapes already drawn on a photo, so they can be changed. */
export async function GET(_request: Request, { params }: Params) {
  const user = await currentWorkingUser();
  const { id, photoId } = await params;
  if (user === null || !UUID.test(id) || !UUID.test(photoId))
    return NextResponse.json({ error: "missing" }, { status: 404 });
  const markup = await inDivision(user, async (tx) => {
    if (!(await mayOpenJob(tx, { userId: user.userId, canSeeAll: can(user.role, "jobs.view_all") }, id)))
      return undefined;
    const mine = await tx.one("SELECT 1 FROM job_photos WHERE id = $1 AND job_id = $2", [photoId, id]);
    if (!mine) return undefined;
    return photoMarkup(tx, photoId);
  });
  if (markup === undefined) return NextResponse.json({ error: "missing" }, { status: 404 });
  return NextResponse.json({ markup }, { headers: { "Cache-Control": "private, no-store" } });
}

/** Saves the marked-up picture (the original is kept), or goes back to the original. */
export async function POST(request: Request, { params }: Params) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "Not allowed." }, { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.json({ error: "Sign in again." }, { status: 401 });
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (!can(user.role, "photos.add")) return NextResponse.json({ error: "Not allowed." }, { status: 403 });
  const { id, photoId } = await params;
  if (!UUID.test(id) || !UUID.test(photoId))
    return NextResponse.json({ error: "That photo wasn't found." }, { status: 404 });
  if (Number(request.headers.get("content-length") ?? 0) > PHOTO_MAX_BYTES + 400 * 1024) {
    return NextResponse.json({ error: "That picture is too big to save." }, { status: 413 });
  }
  const f = await request.formData().catch(() => null);
  if (!f) return NextResponse.json({ error: "That didn't come through. Try again." }, { status: 400 });
  const action = String(f.get("action") ?? "save");
  const problem = await inDivision(user, async (tx) => {
    if (!(await mayOpenJob(tx, { userId: user.userId, canSeeAll: can(user.role, "jobs.view_all") }, id))) {
      return "That photo wasn't found.";
    }
    if (action === "clear") return clearMarkup(tx, photoId, id, user.userId);
    const image = f.get("image");
    const thumb = f.get("thumb");
    let markup: unknown = null;
    try {
      markup = JSON.parse(String(f.get("markup") ?? "null"));
    } catch {
      return "That drawing couldn't be read. Try again.";
    }
    if (!(image instanceof Blob)) return "That picture couldn't be saved.";
    return saveMarkup(tx, {
      photoId,
      jobId: id,
      bytes: new Uint8Array(await image.arrayBuffer()),
      thumb: thumb instanceof Blob ? new Uint8Array(await thumb.arrayBuffer()) : null,
      markup,
      userId: user.userId,
    });
  });
  if (problem) return NextResponse.json({ error: problem }, { status: 400 });
  return NextResponse.json({ ok: true });
}
