import { NextResponse } from "next/server";
import { certificateByToken, certificateSignature } from "@reroof/db";
import { withCertificate } from "@/lib/pick";

export const dynamic = "force-dynamic";

/** A signature image on a certificate, for anyone holding the certificate's link. */
export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const who = new URL(request.url).searchParams.get("who") === "rep" ? "rep" : "homeowner";
  const bytes = await withCertificate(token, async (tx) => {
    const cert = await certificateByToken(tx, token);
    return cert ? certificateSignature(tx, cert.id, who) : null;
  });
  if (!bytes) return new NextResponse("Not found", { status: 404 });
  return new NextResponse(new Uint8Array(bytes), {
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": "private, max-age=3600",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
    },
  });
}
