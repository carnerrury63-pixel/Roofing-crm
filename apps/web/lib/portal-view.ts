import {
  currentAgreement,
  currentInvoice,
  getProfile,
  latestOffer,
  latestQuote,
  listJobDocuments,
  type TenantTx,
} from "@reroof/db";

const BEFORE_SALE = ["lead", "needs_measurement", "measured", "presented"];

/** Everything the homeowner's portal shows, read inside the company's own walls. No costs, no margins. */
export async function loadPortal(tx: TenantTx, jobId: string) {
  const job = await tx.one<{
    customer: string;
    street: string;
    city: string;
    state: string;
    zip: string;
    stage: string;
    install_date: string | null;
    job_number: number | null;
    rep: string | null;
  }>(
    `SELECT c.name AS customer, p.street, p.city, p.state, p.zip, j.stage, to_char(j.install_date, 'YYYY-MM-DD') AS install_date,
            j.job_number, u.name AS rep
       FROM jobs j JOIN customers c ON c.id = j.customer_id JOIN properties p ON p.id = j.property_id
       LEFT JOIN users u ON u.id = j.sales_rep_id WHERE j.id = $1`,
    [jobId],
  );
  if (!job) return null;
  const [profile, quote, agreement, docs, offer, invoice, settings] = await Promise.all([
    getProfile(tx),
    latestQuote(tx, jobId),
    currentAgreement(tx, jobId),
    listJobDocuments(tx, jobId),
    latestOffer(tx, jobId),
    currentInvoice(tx, jobId),
    tx.one<{ time_zone: string; has_logo: boolean }>(
      "SELECT time_zone, logo IS NOT NULL AS has_logo FROM tenant_settings",
    ),
  ]);
  const beforeSale = BEFORE_SALE.includes(job.stage);
  return {
    job: { ...job, first: job.customer.split(/\s+/)[0] ?? job.customer },
    company: { ...profile, hasLogo: settings?.has_logo ?? false },
    timeZone: settings?.time_zone ?? "America/Chicago",
    // Options only while the homeowner is still deciding; once there's an agreement, it shows instead.
    options:
      quote && beforeSale && !(agreement && !agreement.voidedAt)
        ? quote.options.map((o) => ({
            key: o.key,
            label: o.label,
            warranty: o.warranty,
            priceCents: o.priceCents,
            depositCents: o.depositCents,
          }))
        : [],
    agreement: agreement && !agreement.voidedAt ? agreement : null,
    documents: docs.filter((d) => !d.voidedAt),
    offer: offer && !offer.cancelled && (offer.pickedDay || offer.expiresAt > new Date()) ? offer : null,
    invoice,
  };
}
