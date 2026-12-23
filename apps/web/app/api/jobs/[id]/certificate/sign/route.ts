import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { currentCertificate, signAsHomeowner, signAsRep, SIGNATURE_MAX_BYTES, recordSignature } from "@reroof/db";
import { CONSENT_NEEDED, signatureEvidence } from "@/lib/signature-evidence";
import { mayOpenJob, UUID } from "@/lib/jobs";
import { currentWorkingUser, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

/** Signing in person on the office app: the company rep, or the homeowner on the rep's device. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.json({ error: "Sign in again." }, { status: 401 });
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (!can(user.role, "jobs.edit"))
    return NextResponse.json({ error: "You can't sign for the company." }, { status: 403 });
  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (Number(request.headers.get("content-length") ?? 0) > SIGNATURE_MAX_BYTES + 20_000) {
    return NextResponse.json({ error: "That signature is too big. Clear it and sign again." }, { status: 413 });
  }
  const f = await request.formData();
  const file = f.get("signature");
  if (!(file instanceof Blob)) return NextResponse.json({ error: "Sign in the box first." }, { status: 400 });
  const bytes = new Uint8Array(await file.arrayBuffer());
  const who = f.get("who") === "homeowner" ? "homeowner" : "rep";
  const evidence = signatureEvidence(request, f);
  if (!evidence.consented) return NextResponse.json({ error: CONSENT_NEEDED }, { status: 400 });
  const problem = await inDivision(user, async (tx) => {
    if (!(await mayOpenJob(tx, { userId: user.userId, canSeeAll: can(user.role, "jobs.view_all") }, id))) {
      return "That job wasn't found.";
    }
    const cert = await currentCertificate(tx, id);
    if (cert === null) return "Make the certificate first.";
    const problem =
      who === "homeowner"
        ? await signAsHomeowner(tx, {
            certificateId: cert.id,
            signature: bytes,
            typedName: String(f.get("name") ?? ""),
          })
        : await signAsRep(tx, { certificateId: cert.id, signature: bytes, userId: user.userId });
    if (problem !== null) return problem;
    const signed = await tx.one<{ n: string | null }>(
      `SELECT ${who === "homeowner" ? "homeowner_signed_name" : "rep_name"} AS n FROM completion_certificates WHERE id = $1`,
      [cert.id],
    );
    return recordSignature(tx, {
      jobId: id,
      subject: "certificate",
      subjectId: cert.id,
      signerRole: who,
      signerName: signed?.n ?? String(f.get("name") ?? ""),
      signature: bytes,
      evidence,
    });
  });
  if (problem === null) return NextResponse.json({ ok: true });
  return NextResponse.json({ error: problem }, { status: 400 });
}
