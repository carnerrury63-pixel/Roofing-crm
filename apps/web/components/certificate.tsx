import { SignatureLines } from "@/components/signature-lines";
import type { Certificate } from "@reroof/db";
import { formatDollars } from "@reroof/workflow";

function longDate(iso: string): string {
  return new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${iso.slice(0, 10)}T12:00:00Z`),
  );
}

/** The certificate of completion as the carrier sees it. Light and printable. */
export function CertificateDoc({
  cert,
  company,
  logoUrl,
  homeownerSlot,
  repSlot,
  lines,
}: {
  cert: Certificate;
  company: { name: string; phone: string; licenses: string };
  logoUrl: string | null;
  homeownerSlot?: React.ReactNode;
  repSlot?: React.ReactNode;
  /** Small lines under each signature: when, where and from what device. */
  lines?: { homeowner?: string[] | undefined; rep?: string[] | undefined };
}) {
  const sig = (who: "homeowner" | "rep") => `/api/coc/${cert.token}/signature?who=${who}`;
  return (
    <article className="coc">
      <header className="coc-head">
        {logoUrl ? <img className="inv-logo" src={logoUrl} alt={company.name} /> : <strong>{company.name}</strong>}
        <div className="inv-meta">
          <strong>Claim {cert.claimNumber}</strong>
          <span>{cert.carrierName}</span>
        </div>
      </header>
      <h1 className="coc-title">Certificate of Completion</h1>
      <dl className="coc-facts">
        <dt>Insured</dt>
        <dd>{cert.homeownerName}</dd>
        <dt>Property</dt>
        <dd>{cert.address}</dd>
        <dt>Carrier</dt>
        <dd>{cert.carrierName}</dd>
        <dt>Claim number</dt>
        <dd>{cert.claimNumber}</dd>
        {cert.policyNumber && (
          <>
            <dt>Policy number</dt>
            <dd>{cert.policyNumber}</dd>
          </>
        )}
        {cert.dateOfLoss && (
          <>
            <dt>Date of loss</dt>
            <dd>{longDate(cert.dateOfLoss)}</dd>
          </>
        )}
        <dt>Work completed</dt>
        <dd>{longDate(cert.completedOn)}</dd>
        <dt>Total contract price per the insurance scope</dt>
        <dd className="coc-total">{formatDollars(cert.scopeTotalCents)}</dd>
      </dl>
      <p className="coc-text">
        The undersigned confirm that the roofing work described in the insurance scope for the claim above has been
        completed at the property above by {company.name}, and that the insured has inspected the work and accepts it as
        complete.
      </p>
      <div className="coc-signs">
        <div className="coc-sign">
          {cert.homeownerSigned ? (
            <>
              <img src={sig("homeowner")} alt={`Signature of ${cert.homeownerSigned.name}`} />
              <span className="coc-line">{cert.homeownerSigned.name}</span>
              <span className="coc-sub">Insured · signed {longDate(cert.homeownerSigned.on)}</span>
              <SignatureLines lines={lines?.homeowner} />
            </>
          ) : (
            (homeownerSlot ?? (
              <>
                <span className="coc-blank" />
                <span className="coc-sub">Insured · not signed yet</span>
              </>
            ))
          )}
        </div>
        <div className="coc-sign">
          {cert.repSigned ? (
            <>
              <img src={sig("rep")} alt={`Signature of ${cert.repSigned.name}`} />
              <span className="coc-line">
                {cert.repSigned.name}
                {cert.repSigned.title ? `, ${cert.repSigned.title}` : ""}
              </span>
              <span className="coc-sub">
                {company.name} · signed {longDate(cert.repSigned.on)}
              </span>
              <SignatureLines lines={lines?.rep} />
            </>
          ) : (
            (repSlot ?? (
              <>
                <span className="coc-blank" />
                <span className="coc-sub">{company.name} · not signed yet</span>
              </>
            ))
          )}
        </div>
      </div>
      <footer className="inv-foot">
        <span>{company.name}</span>
        {company.phone && <span>{company.phone}</span>}
        {company.licenses && <span>{company.licenses}</span>}
      </footer>
    </article>
  );
}
