import { NextResponse } from "next/server";
import { certificateByToken, signAsHomeowner, SIGNATURE_MAX_BYTES } from "@reroof/db";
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
  const problem = await withCertificate(token, async (tx) => {
    const cert = await certificateByToken(tx, token);
    if (cert === null) return "This link doesn't work anymore.";
    return signAsHomeowner(tx, { certificateId: cert.id, signature: bytes, typedName: String(f.get("name") ?? "") });
  });
  if (problem === null) return NextResponse.json({ ok: true });
  return NextResponse.json({ error: problem }, { status: 400 });
}
