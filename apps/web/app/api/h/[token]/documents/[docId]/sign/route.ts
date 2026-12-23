import { NextResponse } from "next/server";
import { recordSignature, SIGNATURE_MAX_BYTES, signJobDocument } from "@reroof/db";
import { UUID } from "@/lib/jobs";
import { withPortal } from "@/lib/pick";
import { sameOrigin } from "@/lib/server";
import { CONSENT_NEEDED, signatureEvidence } from "@/lib/signature-evidence";

export const dynamic = "force-dynamic";

/** The homeowner signs a document from their own portal link. */
export async function POST(request: Request, { params }: { params: Promise<{ token: string; docId: string }> }) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const { token, docId } = await params;
  if (!UUID.test(docId)) return NextResponse.json({ error: "Not found" }, { status: 404 });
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
  const bytes = new Uint8Array(await file.arrayBuffer());
  const out = await withPortal(token, async (tx, link): Promise<{ problem: string | null }> => {
    const p = await signJobDocument(tx, {
      jobId: link.jobId,
      documentId: docId,
      who: "homeowner",
      signature: bytes,
      typedName: String(f.get("name") ?? ""),
      userId: null,
    });
    if (p !== null) return { problem: p };
    const name = await tx.one<{ n: string }>("SELECT homeowner_signed_name AS n FROM job_documents WHERE id = $1", [
      docId,
    ]);
    await recordSignature(tx, {
      jobId: link.jobId,
      subject: "document",
      subjectId: docId,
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
