import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { SIGNATURE_MAX_BYTES, signJobDocument } from "@reroof/db";
import { mayOpenJob, UUID } from "@/lib/jobs";
import { currentWorkingUser, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

/** The homeowner signs on the company's device, or someone from the company signs its side. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string; docId: string }> }) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.json({ error: "Sign in again." }, { status: 401 });
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (!can(user.role, "jobs.edit")) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const { id, docId } = await params;
  if (!UUID.test(id) || !UUID.test(docId)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (Number(request.headers.get("content-length") ?? 0) > SIGNATURE_MAX_BYTES + 20_000) {
    return NextResponse.json({ error: "That signature is too big. Clear it and sign again." }, { status: 413 });
  }
  const f = await request.formData();
  const file = f.get("signature");
  if (!(file instanceof Blob)) return NextResponse.json({ error: "Sign in the box first." }, { status: 400 });
  const who = f.get("who") === "company" ? "company" : "homeowner";
  const bytes = new Uint8Array(await file.arrayBuffer());
  const problem = await inDivision(user, async (tx) => {
    if (!(await mayOpenJob(tx, { userId: user.userId, canSeeAll: can(user.role, "jobs.view_all") }, id))) {
      return "That job wasn't found.";
    }
    let name = String(f.get("name") ?? "");
    if (who === "company") {
      name = (await tx.one<{ name: string }>("SELECT name FROM users WHERE id = $1", [user.userId]))?.name ?? name;
    }
    return signJobDocument(tx, {
      jobId: id,
      documentId: docId,
      who,
      signature: bytes,
      typedName: name,
      userId: user.userId,
    });
  });
  return problem === null ? NextResponse.json({ ok: true }) : NextResponse.json({ error: problem }, { status: 400 });
}
