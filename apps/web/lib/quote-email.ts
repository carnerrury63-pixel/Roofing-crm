import { getProfile, latestQuote, type TenantTx } from "@reroof/db";
import { formatDollars } from "@reroof/workflow";
import { signedDocumentPdf } from "./signed-pdf";

type JobFacts = {
  customer: string;
  first: string;
  street: string;
  city: string;
  state: string;
  zip: string;
  rep: string | null;
};

async function jobFacts(tx: TenantTx, jobId: string): Promise<JobFacts | null> {
  const r = await tx.one<{
    customer: string;
    street: string;
    city: string;
    state: string;
    zip: string;
    rep: string | null;
  }>(
    `SELECT c.name AS customer, p.street, p.city, p.state, p.zip, u.name AS rep
       FROM jobs j JOIN customers c ON c.id = j.customer_id JOIN properties p ON p.id = j.property_id
       LEFT JOIN users u ON u.id = j.sales_rep_id WHERE j.id = $1`,
    [jobId],
  );
  return r ? { ...r, first: r.customer.split(/\s+/)[0] ?? r.customer } : null;
}

const signOff = (rep: string | null, company: string, phone: string, email: string) =>
  [rep ? `${rep}` : null, company, [phone, email].filter(Boolean).join(" · ") || null].filter(Boolean).join("\n");

/** The quote email's words, ready to edit before sending. */
export async function draftQuoteEmail(
  tx: TenantTx,
  jobId: string,
): Promise<{ subject: string; body: string; quoteId: string } | { problem: string }> {
  const [quote, job, profile] = await Promise.all([latestQuote(tx, jobId), jobFacts(tx, jobId), getProfile(tx)]);
  if (!job) return { problem: "That job wasn't found." };
  if (!quote || quote.options.length === 0) return { problem: "Build the quote first." };
  const lines = quote.options.map(
    (o) => `• ${o.label}: ${formatDollars(o.priceCents)} (${o.warranty}). Deposit ${formatDollars(o.depositCents)}.`,
  );
  return {
    quoteId: quote.id,
    subject: `Your roof quote from ${profile.companyName}`,
    body: [
      `Hi ${job.first},`,
      "",
      `Thank you for having us out to ${job.street}. Here are your roof options:`,
      "",
      ...lines,
      "",
      "The full quote is attached. Reply to this email or give us a call with any questions, or when you're ready to get on the schedule.",
      "",
      signOff(job.rep, profile.companyName, profile.phone, profile.email),
    ].join("\n"),
  };
}

/** The quote as a PDF to attach: each roof option with its price and deposit. */
export async function quotePdf(tx: TenantTx, jobId: string): Promise<{ bytes: Uint8Array; name: string } | null> {
  const [quote, job, profile] = await Promise.all([latestQuote(tx, jobId), jobFacts(tx, jobId), getProfile(tx)]);
  if (!quote || !job) return null;
  const bytes = await signedDocumentPdf({
    title: "Roof quote",
    company: profile.companyName,
    homeowner: job.customer,
    address: `${job.street}, ${job.city}, ${job.state} ${job.zip}`,
    summary: quote.options.map((o) => ({
      heading: o.label,
      rows: [
        ["Warranty", o.warranty],
        ["Roof size (with waste)", `${o.orderSquares} squares`],
        ["Price", formatDollars(o.priceCents)],
        ["Deposit", formatDollars(o.depositCents)],
      ] as [string, string][],
    })),
    body: [
      `Quote made ${quote.madeOn}${job.rep ? ` by ${job.rep}` : ""}.`,
      "",
      [profile.companyName, [profile.phone, profile.email, profile.website].filter(Boolean).join("  |  ")]
        .filter(Boolean)
        .join("\n"),
    ].join("\n"),
    original: null,
    signatures: [],
    footer: `Roof quote - ${profile.companyName} - ${job.customer}`,
  });
  return { bytes, name: `Roof quote - ${job.customer.replace(/[^\w.\- ]/g, "_").slice(0, 80)}.pdf` };
}

/** The contract email's words. */
export async function draftContractEmail(
  tx: TenantTx,
  jobId: string,
  signed: boolean,
): Promise<{ subject: string; body: string } | { problem: string }> {
  const [job, profile] = await Promise.all([jobFacts(tx, jobId), getProfile(tx)]);
  if (!job) return { problem: "That job wasn't found." };
  return {
    subject: signed
      ? `Your signed roofing agreement - ${profile.companyName}`
      : `Your roofing agreement - ${profile.companyName}`,
    body: [
      `Hi ${job.first},`,
      "",
      signed
        ? `Attached is your signed roofing agreement for ${job.street}. Please keep it for your records.`
        : `Attached is your roofing agreement for ${job.street} to look over. Reply to this email or call with any questions.`,
      "",
      signOff(job.rep, profile.companyName, profile.phone, profile.email),
    ].join("\n"),
  };
}
