import { NextResponse } from "next/server";
import { certificateByToken, recordSignature, signAsHomeowner, SIGNATURE_MAX_BYTES } from "@reroof/db";
import { CONSENT_NEEDED, signatureEvidence } from "@/lib/signature-evidence";
import { withCertificate } from "@/lib/pick";
import { sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

/** The homeowner signs from their own link. */
export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const { token } = await params;
  if (Number(request.headers.get("content-length") ?? 0) > SIGNATURE_MAX_BYTES + 20_000) {
    return NextResponse.json({ error: "That signature is too big. Clear it and sign again." }, { status: 413 });
  }
  const f = await request.formData();
  const file = f.get("signature");
  if (!(file instanceof Blob)) return NextResponse.json({ error: "Sign in the box first." }, { status: 400 });
  const bytes = new Uint8Array(await file.arrayBuffer());
  const evidence = signatureEvidence(request, f, true);
  if (!evidence.consented) return NextResponse.json({ error: CONSENT_NEEDED }, { status: 400 });
  const problem = await withCertificate(token, async (tx): Promise<string | null> => {
    const cert = await certificateByToken(tx, token);
    if (cert === null) return "This link doesn't work anymore.";
    const problem = await signAsHomeowner(tx, {
      certificateId: cert.id,
      signature: bytes,
      typedName: String(f.get("name") ?? ""),
    });
    if (problem !== null) return problem;
    const row = await tx.one<{ job_id: string; n: string | null }>(
      "SELECT job_id, homeowner_signed_name AS n FROM completion_certificates WHERE id = $1",
      [cert.id],
    );
    if (!row) return "This link doesn't work anymore.";
    return recordSignature(tx, {
      jobId: row.job_id,
      subject: "certificate",
      subjectId: cert.id,
      signerRole: "homeowner",
      signerName: row.n ?? String(f.get("name") ?? ""),
      signature: bytes,
      evidence,
    });
  });
  // A link that doesn't open anything comes back as null too: say so, never "signed".
  if (problem === null) {
    const live = await withCertificate(token, async () => true);
    if (!live) return NextResponse.json({ error: "This link doesn't work anymore." }, { status: 404 });
    return NextResponse.json({ ok: true });
  }
  return NextResponse.json({ error: problem }, { status: 400 });
}
