import type { Metadata } from "next";
import { invoiceView } from "@reroof/db";
import { readableTextOn } from "@reroof/theme";
import { formatDollars } from "@reroof/workflow";
import { PrintButton } from "@/components/print-button";
import { tenantOfInvoice, withInvoice } from "@/lib/pick";
import { tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Your invoice",
  robots: { index: false, follow: false },
  referrer: "same-origin",
};

type Props = { params: Promise<{ token: string }> };

function longDate(iso: string): string {
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${iso}T12:00:00Z`),
  );
}

/** The homeowner's final invoice. No login; the balance is live from recorded payments. */
export default async function InvoicePage({ params }: Props) {
  const { token } = await params;
  const view = await withInvoice(token, (tx) => invoiceView(tx, token));
  const tenantId = view ? await tenantOfInvoice(token) : null;
  if (view === null || tenantId === null) {
    return (
      <main className="ho">
        <div className="ho-card">
          <h1>This link doesn&apos;t work</h1>
          <p>Check that you opened the whole link from your message, or contact your roofing company for a new one.</p>
        </div>
      </main>
    );
  }
  const branding = await tenantBranding(tenantId);
  const brand = {
    "--ho-brand": branding.primaryColor,
    "--ho-brand-text": readableTextOn(branding.primaryColor),
  } as React.CSSProperties;
  const paidInFull = view.balanceCents === 0;
  const c = view.company;

  return (
    <main className="ho" style={brand}>
      <div className="ho-card inv">
        <header className="inv-head">
          {branding.logoUrl ? (
            <img className="inv-logo" src={branding.logoUrl} alt={c.name} />
          ) : (
            <p className="ho-company">{c.name}</p>
          )}
          <div className="inv-meta">
            <strong>Invoice {view.number}</strong>
            <span>{longDate(view.issuedOn)}</span>
            {view.jobNumber !== null && <span>Job #{view.jobNumber}</span>}
          </div>
        </header>

        <div className={`inv-due ${paidInFull ? "is-paid" : ""}`}>
          <span>{paidInFull ? "Paid in full" : "Balance due"}</span>
          <strong>{formatDollars(view.balanceCents)}</strong>
        </div>

        <p className="inv-to">
          <span>Bill to</span>
          {view.customerName}
          <br />
          {view.address}
        </p>

        <table className="inv-lines">
          <tbody>
            <tr>
              <td>Roof replacement{view.optionLabel ? ` · ${view.optionLabel}` : ""}</td>
              <td>{formatDollars(view.amountCents)}</td>
            </tr>
            {view.payments.map((p, i) => (
              <tr key={i} className="inv-paid">
                <td>
                  {p.kind} {p.amountCents < 0 ? "sent" : "received"} {longDate(p.receivedOn)}
                </td>
                <td>
                  {p.amountCents < 0 ? "+" : "−"}
                  {formatDollars(Math.abs(p.amountCents))}
                </td>
              </tr>
            ))}
            <tr className="inv-total">
              <td>{paidInFull ? "Balance" : "Balance due"}</td>
              <td>{formatDollars(view.balanceCents)}</td>
            </tr>
          </tbody>
        </table>

        {!paidInFull && (
          <p className="inv-how">
            Pay by check made out to <strong>{c.name}</strong>
            {c.phone ? (
              <>
                , or call <a href={`tel:${c.phone}`}>{c.phone}</a> to pay another way
              </>
            ) : null}
            .
          </p>
        )}
        <p className="inv-thanks">Thank you for trusting us with your home.</p>

        <footer className="inv-foot">
          <span>{c.name}</span>
          {c.phone && <span>{c.phone}</span>}
          {c.email && <span>{c.email}</span>}
          {c.website && <span>{c.website}</span>}
          {c.licenses && <span>{c.licenses}</span>}
        </footer>
        <PrintButton />
      </div>
    </main>
  );
}
