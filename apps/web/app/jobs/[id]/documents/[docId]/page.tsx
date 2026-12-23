import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { can } from "@reroof/auth";
import { documentTemplate, jobDocument, signatureRecords } from "@reroof/db";
import { SignaturePad } from "@/components/signature-pad";
import { SignatureLines } from "@/components/signature-lines";
import { linesFor } from "@/lib/signature-print";
import { mayOpenJob, UUID } from "@/lib/jobs";
import { inDivision, requireUser, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Document", robots: { index: false, follow: false } };

/** One document on a job, shown for the homeowner to read and sign on the company's device. */
export default async function JobDocumentPage({ params }: { params: Promise<{ id: string; docId: string }> }) {
  const user = await requireUser();
  const { id, docId } = await params;
  if (!UUID.test(id) || !UUID.test(docId)) notFound();
  const data = await inDivision(user, async (tx) => {
    if (!(await mayOpenJob(tx, { userId: user.userId, canSeeAll: can(user.role, "jobs.view_all") }, id))) return null;
    const d = await jobDocument(tx, docId);
    if (!d || d.jobId !== id) return null;
    const tz =
      (await tx.one<{ time_zone: string }>("SELECT time_zone FROM tenant_settings"))?.time_zone ?? "America/Chicago";
    return {
      d,
      tz,
      records: await signatureRecords(tx, "document", d.id),
      template: d.kind === "pdf" ? await documentTemplate(tx, d.templateId) : null,
    };
  });
  if (data === null) notFound();
  const { d, tz, template, records } = data;
  const branding = await tenantBranding(user.tenantId);
  const when = (x: Date) =>
    new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeStyle: "short", timeZone: tz }).format(x);
  const canSign = can(user.role, "jobs.edit") && !d.voidedAt;
  return (
    <main className="ho">
      <div className="ho-card inv po-sheet agreement">
        <p className="no-print small">
          <a href={`/jobs/${id}#documents`}>← Back to the job</a>
        </p>
        <header className="inv-head">
          {branding.logoUrl ? (
            <img className="inv-logo" src={branding.logoUrl} alt={branding.companyName} />
          ) : (
            <strong>{branding.companyName}</strong>
          )}
          <div className="inv-meta">
            <strong>{d.title}</strong>
            <span>{d.homeownerName}</span>
          </div>
        </header>
        {d.voidedAt && <p className="po-void">VOIDED: {d.voidReason}</p>}
        {d.kind === "pdf" ? (
          <div className="doc-pdf">
            <a className="btn btn-quiet" href={`/api/documents/${d.templateId}/pdf`} target="_blank" rel="noopener">
              Read the document
              {template?.pdfPages ? ` (${template.pdfPages} page${template.pdfPages === 1 ? "" : "s"})` : ""}
            </a>
            <p className="small muted">It opens in a new tab. Come back here to sign.</p>
          </div>
        ) : (
          <div className="agr-terms">
            {(d.body ?? "").split(/\n{2,}/).map((p, i) => (
              <p key={i}>{p}</p>
            ))}
          </div>
        )}

        <h2 className="agr-h">Homeowner</h2>
        {d.homeownerSignedAt ? (
          <div className="agr-signed">
            <img
              src={`/api/jobs/${id}/documents/${d.id}/signature?who=homeowner`}
              alt={`Signature of ${d.homeownerSignedName ?? ""}`}
            />
            <p>
              <strong>{d.homeownerSignedName}</strong>, signed {when(d.homeownerSignedAt)}
            </p>
            <SignatureLines lines={linesFor(records, "homeowner", tz)} />
          </div>
        ) : canSign ? (
          <SignaturePad
            action={`/api/jobs/${id}/documents/${d.id}/sign`}
            fields={{ who: "homeowner" }}
            label={`Homeowner: by signing, you agree to “${d.title}”`}
            askName
            button="Sign"
          />
        ) : (
          <p className="muted">Not signed.</p>
        )}

        {d.companySigns && (
          <>
            <h2 className="agr-h">{branding.companyName}</h2>
            {d.companySignedAt ? (
              <div className="agr-signed">
                <img
                  src={`/api/jobs/${id}/documents/${d.id}/signature?who=company`}
                  alt={`Signature of ${d.companySignedName ?? ""}`}
                />
                <p>
                  <strong>{d.companySignedName}</strong>, signed {when(d.companySignedAt)}
                </p>
                <SignatureLines lines={linesFor(records, "company", tz)} />
              </div>
            ) : canSign ? (
              <SignaturePad
                action={`/api/jobs/${id}/documents/${d.id}/sign`}
                fields={{ who: "company" }}
                label="Company: sign as yourself"
                button="Sign for the company"
              />
            ) : (
              <p className="muted">Not signed.</p>
            )}
          </>
        )}
        <p className="no-print">
          <a className="btn btn-primary" href={`/api/jobs/${id}/documents/${d.id}/pdf`} target="_blank" rel="noopener">
            Download the signed PDF
          </a>
        </p>
      </div>
    </main>
  );
}
