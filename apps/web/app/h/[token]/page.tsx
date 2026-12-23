import type { Metadata } from "next";
import { readableTextOn } from "@reroof/theme";
import { formatDollars } from "@reroof/workflow";
import { SignaturePad } from "@/components/signature-pad";
import { withPortal } from "@/lib/pick";
import { loadPortal } from "@/lib/portal-view";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Your roofing project",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

type Props = { params: Promise<{ token: string }> };

const dayName = (d: string) =>
  new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" }).format(
    new Date(`${d}T12:00:00Z`),
  );

/** The homeowner's own page for their job: quote, agreement to sign, documents, install date, invoice. */
export default async function PortalPage({ params }: Props) {
  const { token } = await params;
  const view = await withPortal(token, async (tx, link) => ({ link, data: await loadPortal(tx, link.jobId) }), {
    count: true,
  });
  if (!view?.data) {
    return (
      <main className="ho">
        <div className="ho-card">
          <h1>This link doesn&apos;t work</h1>
          <p>It may have expired or been turned off. Ask your roofing company for a new one.</p>
        </div>
      </main>
    );
  }
  const { data, link } = view;
  const { job, company, agreement, documents, options, offer, invoice } = data;
  const color = company.primaryColor || "#2563eb";
  const brand = { "--ho-brand": color, "--ho-brand-text": readableTextOn(color) } as React.CSSProperties;
  const when = (d: Date) =>
    new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeStyle: "short", timeZone: data.timeZone }).format(d);
  const toSign = documents.filter((d) => !d.homeownerSignedAt);
  const signed = documents.filter((d) => d.homeownerSignedAt);

  return (
    <main className="ho hp" style={brand}>
      <div className="ho-card hp-card">
        <header className="hp-head">
          {company.hasLogo ? (
            <img className="rp-logo" src={`/api/logo/${link.tenantId}`} alt={company.companyName} />
          ) : (
            <p className="ho-company">{company.companyName}</p>
          )}
          <h1>Hi {job.first}</h1>
          <p>
            Your roofing project at {job.street}, {job.city}
            {job.job_number ? ` · Job #${job.job_number}` : ""}
          </p>
        </header>

        {(agreement && !agreement.signedAt) || toSign.length > 0 ? (
          <p className="hp-todo">
            <strong>Waiting on you:</strong>{" "}
            {[
              agreement && !agreement.signedAt ? "sign your agreement" : null,
              toSign.length ? `sign ${toSign.length === 1 ? "1 document" : `${toSign.length} documents`}` : null,
            ]
              .filter(Boolean)
              .join(" and ")}
            .
          </p>
        ) : null}

        {options.length > 0 && (
          <section className="hp-sec">
            <h2>Your roof options</h2>
            <ul className="hp-options">
              {options.map((o) => (
                <li key={o.key}>
                  <strong>{o.label}</strong>
                  <span className="hp-price">{formatDollars(o.priceCents)}</span>
                  <span className="hp-sub">
                    {o.warranty} · deposit {formatDollars(o.depositCents)}
                  </span>
                </li>
              ))}
            </ul>
            <p className="hp-note">
              Ready to go ahead? Call or text us and we&apos;ll send your agreement here to sign.
            </p>
          </section>
        )}

        {agreement && (
          <section className="hp-sec" id="agreement">
            <h2>Your agreement</h2>
            <dl className="hp-facts">
              <div>
                <dt>Roof system</dt>
                <dd>{agreement.scope.optionLabel}</dd>
              </div>
              <div>
                <dt>Warranty</dt>
                <dd>{agreement.scope.warranty}</dd>
              </div>
              {agreement.scope.colors.map((c) => (
                <div key={c.label}>
                  <dt>{c.label}</dt>
                  <dd>{c.description}</dd>
                </div>
              ))}
              <div>
                <dt>Price</dt>
                <dd>{formatDollars(agreement.priceCents)}</dd>
              </div>
              <div>
                <dt>Deposit</dt>
                <dd>{formatDollars(agreement.depositCents)}</dd>
              </div>
            </dl>
            <details className="hp-terms">
              <summary>Read the full terms</summary>
              <pre>{agreement.terms}</pre>
              {agreement.contractTemplateId && (
                <p>
                  Your company&apos;s contract is included in the{" "}
                  <a href={`/api/h/${token}/agreement/pdf`} target="_blank" rel="noopener noreferrer">
                    full agreement (PDF)
                  </a>
                  .
                </p>
              )}
            </details>
            {agreement.signedAt ? (
              <div className="hp-done">
                <p>
                  Signed by <strong>{agreement.signedName}</strong> on {when(agreement.signedAt)}.
                </p>
                <a
                  className="ho-button ho-button-quiet"
                  href={`/api/h/${token}/agreement/pdf`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Download your signed agreement
                </a>
              </div>
            ) : (
              <SignaturePad
                action={`/api/h/${token}/agreement/sign`}
                fields={{ agreement: agreement.id }}
                label="Sign here to accept this agreement"
                askName
                button="Sign the agreement"
              />
            )}
          </section>
        )}

        {toSign.map((d) => (
          <section className="hp-sec" key={d.id}>
            <h2>{d.title}</h2>
            {d.kind === "text" && d.body ? (
              <pre className="hp-doc">{d.body}</pre>
            ) : (
              <p>
                <a href={`/api/h/${token}/documents/${d.id}/pdf`} target="_blank" rel="noopener noreferrer">
                  Read the document (PDF)
                </a>
              </p>
            )}
            <SignaturePad
              action={`/api/h/${token}/documents/${d.id}/sign`}
              fields={{}}
              label={`Sign here to agree to “${d.title}”`}
              askName
              button="Sign"
            />
          </section>
        ))}

        {(offer || job.install_date) && (
          <section className="hp-sec">
            <h2>Install date</h2>
            {job.install_date ? (
              <p className="hp-big">{dayName(job.install_date)}</p>
            ) : offer && !offer.pickedDay ? (
              <>
                <p>Pick the day that works for you.</p>
                <a className="ho-button" href={`/pick/${offer.token}`}>
                  Pick your install date
                </a>
              </>
            ) : offer?.pickedDay ? (
              <p className="hp-big">{dayName(offer.pickedDay)}</p>
            ) : null}
          </section>
        )}

        {invoice && (
          <section className="hp-sec">
            <h2>Invoice</h2>
            <p>
              Invoice #{invoice.number} · {formatDollars(invoice.amountCents)}
            </p>
            <a className="ho-button ho-button-quiet" href={`/invoice/${invoice.token}`}>
              See your invoice
            </a>
          </section>
        )}

        {signed.length > 0 && (
          <section className="hp-sec">
            <h2>Signed documents</h2>
            <ul className="hp-list">
              {signed.map((d) => (
                <li key={d.id}>
                  <a href={`/api/h/${token}/documents/${d.id}/pdf`} target="_blank" rel="noopener noreferrer">
                    {d.title}
                  </a>
                  <span className="hp-sub"> · signed {d.homeownerSignedAt ? when(d.homeownerSignedAt) : ""}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        <footer className="hp-foot">
          <p>
            <strong>{company.companyName}</strong>
            {job.rep ? ` · ${job.rep}` : ""}
          </p>
          <p className="hp-contact">
            {company.phone && <a href={`tel:${company.phone.replace(/[^\d+]/g, "")}`}>{company.phone}</a>}
            {company.email && <a href={`mailto:${company.email}`}>{company.email}</a>}
          </p>
        </footer>
      </div>
    </main>
  );
}
