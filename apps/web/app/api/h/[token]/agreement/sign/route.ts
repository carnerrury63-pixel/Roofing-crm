import { NextResponse } from "next/server";
import { recordSignature, SIGNATURE_MAX_BYTES, signAgreement } from "@reroof/db";
import { UUID } from "@/lib/jobs";
import { withPortal } from "@/lib/pick";
import { sameOrigin } from "@/lib/server";
import { CONSENT_NEEDED, signatureEvidence } from "@/lib/signature-evidence";

export const dynamic = "force-dynamic";

/** The homeowner signs their agreement from their own portal link. */
export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const { token } = await params;
  // A link that opens nothing learns nothing more.
  if (!(await withPortal(token, async () => true, { count: false }))) {
    return NextResponse.json({ error: "This link doesn't work anymore." }, { status: 404 });
  }
  if (Number(request.headers.get("content-length") ?? 0) > SIGNATURE_MAX_BYTES + 20_000) {
    return NextResponse.json({ error: "That signature is too big. Clear it and sign again." }, { status: 413 });
  }
  const f = await request.formData();
  const file = f.get("signature");
  if (!(file instanceof Blob)) return NextResponse.json({ error: "Sign in the box first." }, { status: 400 });
  const evidence = signatureEvidence(request, f, true);
  if (!evidence.consented) return NextResponse.json({ error: CONSENT_NEEDED }, { status: 400 });
  const agreementId = String(f.get("agreement") ?? "");
  if (!UUID.test(agreementId)) return NextResponse.json({ error: "This agreement wasn't found." }, { status: 400 });
  const bytes = new Uint8Array(await file.arrayBuffer());
  const out = await withPortal(token, async (tx, link): Promise<{ problem: string | null }> => {
    const tz =
      (await tx.one<{ time_zone: string }>("SELECT time_zone FROM tenant_settings"))?.time_zone ?? "America/Chicago";
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date());
    const p = await signAgreement(tx, {
      jobId: link.jobId,
      agreementId,
      signature: bytes,
      typedName: String(f.get("name") ?? ""),
      today,
    });
    if (p !== null) return { problem: p };
    const name = await tx.one<{ n: string }>("SELECT homeowner_signed_name AS n FROM job_agreements WHERE id = $1", [
      agreementId,
    ]);
    await tx.query(
      "INSERT INTO audit_log (actor_user_id, action, entity, entity_id, data) VALUES (NULL, 'portal.agreement_signed', 'job', $1, $2)",
      [link.jobId, JSON.stringify({ link: link.linkId })],
    );
    await recordSignature(tx, {
      jobId: link.jobId,
      subject: "agreement",
      subjectId: agreementId,
      signerRole: "homeowner",
      signerName: name?.n ?? String(f.get("name") ?? ""),
      signature: bytes,
      evidence,
    });
    return { problem: null };
  });
  if (out === null) return NextResponse.json({ error: "This link doesn't work anymore." }, { status: 404 });
  if (out.problem !== null) return NextResponse.json({ error: out.problem }, { status: 400 });
  return NextResponse.json({ ok: true });
}
