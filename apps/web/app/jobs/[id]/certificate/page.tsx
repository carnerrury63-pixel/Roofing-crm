import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { can } from "@reroof/auth";
import { currentCertificate, getProfile, signatureRecords } from "@reroof/db";
import { linesFor } from "@/lib/signature-print";
import { CertificateDoc } from "@/components/certificate";
import { PrintButton } from "@/components/print-button";
import { SignaturePad } from "@/components/signature-pad";
import { mayOpenJob, UUID } from "@/lib/jobs";
import { inDivision, pageOrigin, requireUser, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Certificate of Completion" };

/** The certificate in the office app: both sides can sign here in person, then send it. */
export default async function CertificatePage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  if (!can(user.role, "jobs.edit")) redirect("/");
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const data = await inDivision(user, async (tx) => {
    if (!(await mayOpenJob(tx, { userId: user.userId, canSeeAll: can(user.role, "jobs.view_all") }, id))) return null;
    const cert = await currentCertificate(tx, id);
    if (!cert) return null;
    const tz =
      (await tx.one<{ time_zone: string }>("SELECT time_zone FROM tenant_settings"))?.time_zone ?? "America/Chicago";
    return { cert, profile: await getProfile(tx), records: await signatureRecords(tx, "certificate", cert.id), tz };
  });
  if (data === null) redirect(`/jobs/${id}#claim`);
  const [branding, origin] = await Promise.all([tenantBranding(user.tenantId), pageOrigin()]);
  const { cert } = data;
  const bothSigned = cert.homeownerSigned !== null && cert.repSigned !== null;

  return (
    <main className="ho">
      <div className="coc-bar">
        <a href={`/jobs/${id}#claim`}>← Back to the job</a>
        {cert.sentAt ? (
          <span className="coc-status is-sent">Queued to {cert.carrierEmail}</span>
        ) : bothSigned ? (
          <form method="post" action={`/api/jobs/${id}/claim`}>
            <input type="hidden" name="action" value="send" />
            <button className="coc-send" type="submit">
              Send to {cert.carrierName} ({cert.carrierEmail})
            </button>
          </form>
        ) : (
          <span className="coc-status">Needs both signatures before it can be sent</span>
        )}
      </div>
      <div className="ho-card inv coc-card">
        <CertificateDoc
          cert={cert}
          company={{ name: branding.companyName, phone: data.profile.phone, licenses: data.profile.licenses }}
          logoUrl={branding.logoUrl}
          lines={{
            homeowner: linesFor(data.records, "homeowner", data.tz),
            rep: linesFor(data.records, "rep", data.tz),
          }}
          homeownerSlot={
            <SignaturePad
              action={`/api/jobs/${id}/certificate/sign`}
              fields={{ who: "homeowner" }}
              label="Hand the phone to the homeowner to sign"
              askName
              button="Homeowner signs"
            />
          }
          repSlot={
            <SignaturePad
              action={`/api/jobs/${id}/certificate/sign`}
              fields={{ who: "rep" }}
              label={`Sign as ${user.name} for ${branding.companyName}`}
              button="Sign for the company"
            />
          }
        />
        {!cert.homeownerSigned && (
          <label className="copy-link coc-link">
            Or send the homeowner this link to sign on their own phone
            <input readOnly value={`${origin}/coc/${cert.token}`} />
          </label>
        )}
        <PrintButton />
      </div>
    </main>
  );
}
