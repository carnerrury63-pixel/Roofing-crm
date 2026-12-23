import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { recordSignature, SIGNATURE_MAX_BYTES, signAgreement } from "@reroof/db";
import { CONSENT_NEEDED, signatureEvidence } from "@/lib/signature-evidence";
import { loadSnapshot, mayOpenJob, todayIn, UUID } from "@/lib/jobs";
import { currentWorkingUser, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

/** The homeowner signs on the salesperson's device. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.json({ error: "Sign in again." }, { status: 401 });
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (!can(user.role, "quotes.create")) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (Number(request.headers.get("content-length") ?? 0) > SIGNATURE_MAX_BYTES + 20_000) {
    return NextResponse.json({ error: "That signature is too big. Clear it and sign again." }, { status: 413 });
  }
  const f = await request.formData();
  const file = f.get("signature");
  if (!(file instanceof Blob)) return NextResponse.json({ error: "Sign in the box first." }, { status: 400 });
  const bytes = new Uint8Array(await file.arrayBuffer());
  const evidence = signatureEvidence(request, f);
  if (!evidence.consented) return NextResponse.json({ error: CONSENT_NEEDED }, { status: 400 });
  const agreementId = String(f.get("agreement") ?? "");
  const problem = await inDivision(user, async (tx) => {
    if (!(await mayOpenJob(tx, { userId: user.userId, canSeeAll: can(user.role, "jobs.view_all") }, id))) {
      return "That job wasn't found.";
    }
    const loaded = await loadSnapshot(tx, id);
    const problem = await signAgreement(tx, {
      jobId: id,
      agreementId,
      signature: bytes,
      typedName: String(f.get("name") ?? ""),
      today: todayIn(loaded?.timeZone ?? "America/Chicago"),
    });
    if (problem !== null) return problem;
    const name = await tx.one<{ n: string }>("SELECT homeowner_signed_name AS n FROM job_agreements WHERE id = $1", [
      agreementId,
    ]);
    return recordSignature(tx, {
      jobId: id,
      subject: "agreement",
      subjectId: agreementId,
      signerRole: "homeowner",
      signerName: name?.n ?? String(f.get("name") ?? ""),
      signature: bytes,
      evidence,
    });
  });
  if (problem === null) return NextResponse.json({ ok: true });
  return NextResponse.json({ error: problem }, { status: 400 });
}
