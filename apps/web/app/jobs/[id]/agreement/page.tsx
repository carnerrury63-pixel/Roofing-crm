import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { can } from "@reroof/auth";
import { currentAgreement, documentTemplate, signatureRecords } from "@reroof/db";
import { formatDollars } from "@reroof/workflow";
import { PrintButton } from "@/components/print-button";
import { SignaturePad } from "@/components/signature-pad";
import { SignatureLines } from "@/components/signature-lines";
import { linesFor } from "@/lib/signature-print";
import { mayOpenJob, UUID } from "@/lib/jobs";
import { inDivision, requireUser, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Agreement", robots: { index: false, follow: false } };

const when = (d: Date, timeZone: string) =>
  new Intl.DateTimeFormat("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone,
  }).format(d);

/** The agreement, shown to the homeowner on the salesperson's device to read and sign. Prints as a PDF. */
export default async function AgreementPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  if (!can(user.role, "prices.view")) redirect("/");
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const data = await inDivision(user, async (tx) => {
    if (!(await mayOpenJob(tx, { userId: user.userId, canSeeAll: can(user.role, "jobs.view_all") }, id))) return null;
    const tz =
      (await tx.one<{ time_zone: string }>("SELECT time_zone FROM tenant_settings"))?.time_zone ?? "America/Chicago";
    const agreement = await currentAgreement(tx, id);
    const contract = agreement?.contractTemplateId ? await documentTemplate(tx, agreement.contractTemplateId) : null;
    return {
      agreement,
      tz,
      records: agreement ? await signatureRecords(tx, "agreement", agreement.id) : [],
      contractPages: contract?.kind === "pdf" ? (contract.pdfPages ?? 1) : null,
    };
  });
  if (data === null) notFound();
  const a = data.agreement;
  const contractPages = data.contractPages;
  const branding = await tenantBranding(user.tenantId);
  if (a === null) {
    return (
      <main className="ho">
        <div className="ho-card">
          <h1>No agreement yet</h1>
          <p>Write it up from the job page after the homeowner picks the option, colors and price.</p>
          <a href={`/jobs/${id}#agreement`}>Back to the job</a>
        </div>
      </main>
    );
  }
  const balance = a.priceCents - a.depositCents;
  return (
    <main className="ho">
      <div className="ho-card inv po-sheet agreement">
        <p className="no-print small">
          <a href={`/jobs/${id}#agreement`}>← Back to the job</a>
        </p>
        <header className="inv-head">
          {branding.logoUrl ? (
            <img className="inv-logo" src={branding.logoUrl} alt={a.company.name} />
          ) : (
            <strong>{a.company.name}</strong>
          )}
          <div className="inv-meta">
            <strong>Roofing agreement</strong>
            <span>{a.company.phone}</span>
            {a.company.licenses && <span>{a.company.licenses}</span>}
          </div>
        </header>
        <div className="po-parties">
          <div className="inv-to">
            <span>Homeowner</span>
            <strong>{a.homeownerName}</strong>
            <div>{a.address}</div>
          </div>
          <div className="inv-to">
            <span>Contractor</span>
            <strong>{a.company.name}</strong>
            {a.company.address && <div>{a.company.address}</div>}
            {a.company.email && <div>{a.company.email}</div>}
            {a.repName && <div>Salesperson: {a.repName}</div>}
          </div>
        </div>
        <h2 className="agr-h">The work</h2>
        <table className="inv-lines">
          <tbody>
            <tr>
              <td>Roof system</td>
              <td className="num">{a.scope.optionLabel}</td>
            </tr>
            <tr>
              <td>Warranty</td>
              <td className="num">{a.scope.warranty}</td>
            </tr>
            <tr>
              <td>Roof size (with waste)</td>
              <td className="num">{a.scope.squares} squares</td>
            </tr>
            {a.scope.colors.map((c) => (
              <tr key={c.label}>
                <td>{c.label}</td>
                <td className="num">{c.description}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <h2 className="agr-h">Price</h2>
        <table className="inv-lines">
          <tbody>
            <tr className="inv-total">
              <td>Contract price</td>
              <td className="num">{formatDollars(a.priceCents)}</td>
            </tr>
            <tr>
              <td>Deposit due at signing</td>
              <td className="num">{formatDollars(a.depositCents)}</td>
            </tr>
            <tr>
              <td>Balance due when the work is complete</td>
              <td className="num">{formatDollars(balance)}</td>
            </tr>
          </tbody>
        </table>
        <h2 className="agr-h">Terms</h2>
        {a.contractTemplateId && contractPages !== null && (
          <p>
            <a
              className="btn btn-quiet"
              href={`/api/documents/${a.contractTemplateId}/pdf`}
              target="_blank"
              rel="noopener"
            >
              Read the contract ({contractPages} page{contractPages === 1 ? "" : "s"})
            </a>
          </p>
        )}
        <div className="agr-terms">
          {a.terms.split(/\n{2,}/).map((p, i) => (
            <p key={i}>{p}</p>
          ))}
        </div>
        <h2 className="agr-h">Signature</h2>
        {a.signedAt ? (
          <div className="agr-signed">
            <img src={`/api/jobs/${id}/agreement/signature?a=${a.id}`} alt={`Signature of ${a.signedName ?? ""}`} />
            <p>
              <strong>{a.signedName}</strong>, signed {when(a.signedAt, data.tz)}
            </p>
            <SignatureLines lines={linesFor(data.records, "homeowner", data.tz)} />
          </div>
        ) : (
          <SignaturePad
            action={`/api/jobs/${id}/agreement/sign`}
            fields={{ agreement: a.id }}
            label="Homeowner: by signing, you agree to the work, price and terms above"
            askName
            button="Sign the agreement"
          />
        )}
        <p className="inv-foot">
          Agreement {a.number} · written up {when(a.createdAt, data.tz)}
        </p>
        <p className="no-print">
          <a className="btn btn-primary" href={`/api/jobs/${id}/agreement/pdf`} target="_blank" rel="noopener">
            Download as PDF{a.signedAt ? " (signed)" : ""}
          </a>
        </p>
        <PrintButton />
      </div>
    </main>
  );
}
