// The company's integrations page: what is really connected, what works by hand in the meantime, and what is
// waiting on a partner's approval. Nothing is shown as working just because a settings page exists.
import { fileSize, jobFileUsage } from "./job-files.js";
import { getPresentationContent } from "./presentation.js";
import type { TenantTx } from "./tenant-db.js";

export type IntegrationState =
  | "working" // connected and in use
  | "manual" // the built-in way that works today without an outside service
  | "test" // connected in test mode only
  | "awaiting_approval" // needs a partner account, partnership or approval before it can be built or turned on
  | "planned" // will be built; nothing to connect yet
  | "off"; // deliberately off

export const STATE_LABELS: Record<IntegrationState, string> = {
  working: "Working",
  manual: "Works by hand",
  test: "Test mode",
  awaiting_approval: "Waiting on partner approval",
  planned: "Planned",
  off: "Off",
};

export type Integration = {
  key: string;
  name: string;
  state: IntegrationState;
  /** What it does, or what works today. */
  summary: string;
  /** What it takes to connect or turn on, if anything. */
  needs: string | null;
  /** Recent activity in this company, e.g. "12 payments recorded, last on Dec 20". */
  activity: string | null;
  /** Problems to fix, e.g. failed messages. */
  problem: string | null;
  /** Where in RooferPrime to set it up or use it. */
  href: string | null;
  cost: string | null;
};
export type IntegrationGroup = { title: string; items: Integration[] };

export type IntegrationEnv = {
  /** No email service is wired into the app yet; messages wait in the Outbox. */
  emailConnected: boolean;
  smsConnected: boolean;
  roofScanOpen: boolean;
};

const day = (v: Date | string | null) =>
  v === null ? null : new Date(v).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

export async function companyIntegrations(tx: TenantTx, env: IntegrationEnv): Promise<IntegrationGroup[]> {
  const [outbox, pos, payments, measures, scans, photos, presentation] = await Promise.all([
    tx.query<{ channel: string; status: string; n: number; last: Date | null }>(
      `SELECT channel, status, count(*)::int AS n, max(COALESCE(sent_at, created_at)) AS last FROM outbox GROUP BY channel, status`,
    ),
    tx.one<{ n: number; last: Date | null }>("SELECT count(*)::int AS n, max(created_at) AS last FROM purchase_orders"),
    tx.query<{ method: string; n: number; last: Date | null }>(
      "SELECT method, count(*)::int AS n, max(created_at) AS last FROM job_payments WHERE voided_at IS NULL GROUP BY method",
    ),
    tx.one<{ n: number; last: Date | null; uploaded: number }>(
      `SELECT count(*)::int AS n, max(entered_at) AS last,
              count(*) FILTER (WHERE source ~* '(eagle|hover|quick ?measure|roofr|report)')::int AS uploaded
         FROM roof_measurements`,
    ),
    tx.one<{ n: number }>("SELECT count(*)::int AS n FROM roof_scans"),
    tx.one<{ n: number; last: Date | null }>("SELECT count(*)::int AS n, max(created_at) AS last FROM job_photos"),
    getPresentationContent(tx),
  ]);
  const files = await jobFileUsage(tx);
  const ob = (channel: string, status: string) =>
    outbox.find((o) => o.channel === channel && o.status === status)?.n ?? 0;
  const emailFailed = ob("email", "failed");
  const emailReady = ob("email", "ready");
  const emailWaiting = ob("email", "waiting_approval");
  const smsHeld = outbox.filter((o) => o.channel === "sms" && o.status !== "cancelled").reduce((s, o) => s + o.n, 0);
  const paid = payments.reduce((s, p) => s + p.n, 0);
  const lastPaid = payments.reduce<Date | null>((m, p) => (p.last && (!m || p.last > m) ? p.last : m), null);
  const financed = payments.find((p) => p.method === "financing")?.n ?? 0;

  const comingFrom = (name: string, partner: string): Integration => ({
    key: name.toLowerCase().replace(/[^a-z]+/g, "-"),
    name,
    state: "awaiting_approval",
    summary: `Order ${name} reports from the job and fill in the measurements automatically.`,
    needs: `${partner} partner approval for RooferPrime. Until then: enter the numbers from the report, or attach the PDF to the job.`,
    activity: null,
    problem: null,
    href: null,
    cost: "Their report prices, paid to them",
  });

  return [
    {
      title: "Messages",
      items: [
        {
          key: "email",
          name: "Email sending",
          state: env.emailConnected ? "working" : "manual",
          summary: env.emailConnected
            ? "Approved messages go out from your own Gmail or Outlook address."
            : "Homeowner, supplier and crew messages are written and approved in the Outbox. Connect your Gmail or Outlook to send them from your own address, for free.",
          needs: env.emailConnected ? null : "Connect Gmail or Outlook in Settings, Email.",
          activity:
            emailWaiting + emailReady > 0
              ? `${plural(emailWaiting, "message")} waiting for approval, ${plural(emailReady, "message")} ready`
              : null,
          problem: emailFailed ? `${plural(emailFailed, "message")} failed — open the Outbox to retry or cancel` : null,
          href: env.emailConnected ? "/outbox" : "/settings/email",
          cost: null,
        },
        {
          key: "sms",
          name: "Text messages",
          state: env.smsConnected ? "working" : "off",
          summary: "Texts to homeowners and crews.",
          needs: env.smsConnected
            ? null
            : "Off until a texting provider and the carrier registration it requires are approved.",
          activity: smsHeld ? `${plural(smsHeld, "text")} held in the Outbox` : null,
          problem: null,
          href: null,
          cost: env.smsConnected ? null : "Per text, once on",
        },
      ],
    },
    {
      title: "Money",
      items: [
        {
          key: "payments-manual",
          name: "Recording homeowner payments",
          state: "manual",
          summary:
            "Record check, cash, card, bank (ACH) and financing payments on each job; balances, invoices and Books update.",
          needs: null,
          activity: paid ? `${plural(paid, "payment")} recorded, last on ${day(lastPaid)}` : null,
          problem: null,
          href: null,
          cost: null,
        },
        {
          key: "payments-online",
          name: "Online homeowner payments (card and bank)",
          state: "planned",
          summary:
            "Homeowners pay deposits, progress and final payments from a link; money goes straight to your own account and the job balance updates itself.",
          needs: "Built on Stripe Connect; each company connects its own account. Not built yet.",
          activity: null,
          problem: null,
          href: null,
          cost: "Card and bank processing fees, shown before you turn it on",
        },
        {
          key: "quickbooks",
          name: "QuickBooks Online",
          state: "awaiting_approval",
          summary: "Send customers, invoices and payments to QuickBooks.",
          needs:
            "RooferPrime's Intuit developer app and Intuit's production review. Today: export Books to a spreadsheet and import it.",
          activity: null,
          problem: null,
          href: "/books",
          cost: null,
        },
        {
          key: "financing",
          name: "Homeowner financing (GreenSky, GoodLeap, Service Finance, Upgrade)",
          state: "awaiting_approval",
          summary: presentation.financeOffered
            ? `Your presentation shows example monthly payments with ${presentation.financeLender}. Record financed payments on the job.`
            : "Example monthly payments on the presentation and financed payments recorded on the job.",
          needs:
            "Each lender's approval for direct applications and funding updates. Today: send your lender's application link and record funding by hand.",
          activity: financed ? `${plural(financed, "financed payment")} recorded` : null,
          problem: null,
          href: "/onboarding/financing",
          cost: null,
        },
      ],
    },
    {
      title: "Measurements",
      items: [
        {
          key: "measure-manual",
          name: "Measurement entry",
          state: "manual",
          summary:
            "Enter squares, pitch, eaves, rakes, ridges, hips and valleys from any report or tape; a second person can check them before the quote.",
          needs: null,
          activity: measures?.n ? `${plural(measures.n, "measurement")} entered, last on ${day(measures.last)}` : null,
          problem: null,
          href: null,
          cost: null,
        },
        {
          key: "roof-scan",
          name: "RooferPrime automatic roof measurement",
          state: env.roofScanOpen ? "test" : "planned",
          summary: "Measures the roof from public laser-scan data and makes a branded report.",
          needs: env.roofScanOpen
            ? "In testing: check every result against a tape or report before quoting."
            : "Being checked against tape-measured roofs before it opens to companies.",
          activity: scans?.n ? `${plural(scans.n, "roof")} measured` : null,
          problem: null,
          href: null,
          cost: null,
        },
        comingFrom("EagleView", "EagleView"),
        comingFrom("HOVER", "HOVER"),
        comingFrom("GAF QuickMeasure", "GAF"),
        comingFrom("Roofr", "Roofr"),
      ],
    },
    {
      title: "Suppliers",
      items: [
        {
          key: "po-email",
          name: "Purchase orders by email or print",
          state: "manual",
          summary:
            "Material orders are made at Sold with your supplier's items and colors; print, save as PDF, or send from the Outbox.",
          needs: null,
          activity: pos?.n ? `${plural(pos.n, "purchase order")}, last on ${day(pos.last)}` : null,
          problem: null,
          href: "/settings/pricing",
          cost: null,
        },
        ...(["ABC Supply", "SRS Distribution", "QXO"] as const).map((s): Integration => ({
          key: s.toLowerCase().replace(/[^a-z]+/g, "-"),
          name: `${s} direct ordering`,
          state: "awaiting_approval",
          summary:
            "Your account pricing, branch, stock, sending orders and delivery tracking, straight from the supplier.",
          needs: `A partnership with ${s}. Until then, purchase orders go by email or print. No real orders are ever sent while testing.`,
          activity: null,
          problem: null,
          href: null,
          cost: null,
        })),
      ],
    },
    {
      title: "Files and moving in",
      items: [
        {
          key: "photos",
          name: "Photo storage",
          state: "working",
          summary: "FieldCam photos are stored with each job in RooferPrime.",
          needs: null,
          activity: photos?.n ? `${plural(photos.n, "photo")}, last on ${day(photos.last)}` : null,
          problem: null,
          href: "/photos",
          cost: null,
        },
        {
          key: "files",
          name: "Document storage",
          state: "working",
          summary:
            "Insurance scopes, paper contracts, permits and any other files are kept with each job in RooferPrime.",
          needs: null,
          activity: files.files
            ? `${plural(files.files, "file")} (${fileSize(files.bytes)}), last on ${day(files.last)}`
            : null,
          problem: null,
          href: "/files",
          cost: null,
        },
        {
          key: "drive",
          name: "Google Drive or Dropbox copies",
          state: "planned",
          summary: "Keep a copy of every job photo in your own Google Drive or Dropbox.",
          needs: "Not built yet.",
          activity: null,
          problem: null,
          href: null,
          cost: null,
        },
        {
          key: "migration",
          name: "Move in from JobNimbus, AccuLynx, Roofr or a spreadsheet",
          state: "planned",
          summary:
            "Bring customers, open jobs, balances and notes over from your old system's export, with a preview and undo.",
          needs: "Not built yet. Imports will never send messages or orders by themselves.",
          activity: null,
          problem: null,
          href: null,
          cost: null,
        },
      ],
    },
  ];
}
