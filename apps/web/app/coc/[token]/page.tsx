import type { Metadata } from "next";
import { certificateByToken, getProfile } from "@reroof/db";
import { CertificateDoc } from "@/components/certificate";
import { PrintButton } from "@/components/print-button";
import { SignaturePad } from "@/components/signature-pad";
import { withCertificate } from "@/lib/pick";
import { tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Certificate of Completion",
  robots: { index: false, follow: false },
  referrer: "same-origin",
};

/** The certificate on its own link: the homeowner can sign here, and the carrier can view and print it. */
export default async function CertificateLinkPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const data = await withCertificate(token, async (tx, tenantId) => {
    const cert = await certificateByToken(tx, token);
    if (cert === null) return null;
    return { cert, profile: await getProfile(tx), tenantId };
  });
  if (data === null) {
    return (
      <main className="ho">
        <div className="ho-card">
          <h1>This link doesn&apos;t work</h1>
          <p>Check that you opened the whole link, or contact the roofing company for a new one.</p>
        </div>
      </main>
    );
  }
  const branding = await tenantBranding(data.tenantId);
  return (
    <main className="ho">
      <div className="ho-card inv coc-card">
        <CertificateDoc
          cert={data.cert}
          company={{ name: branding.companyName, phone: data.profile.phone, licenses: data.profile.licenses }}
          logoUrl={branding.logoUrl}
          homeownerSlot={
            <SignaturePad
              action={`/api/coc/${token}/sign`}
              fields={{}}
              label="Insured: sign here to confirm the work is complete"
              askName
              button="Sign"
            />
          }
        />
        <PrintButton />
      </div>
    </main>
  );
}
