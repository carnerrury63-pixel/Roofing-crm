import { redirect } from "next/navigation";
import { can } from "@reroof/auth";
import { getSendRules, listOutbox, outboxSummary, currentMailbox } from "@reroof/db";
import { OutboxList } from "@/components/job-panels";
import { Shell } from "@/components/shell";
import { db, inDivision, requireUser, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<Record<string, string | undefined>> };

const DONE: Record<string, string> = {
  approve: "Approved.",
  sent: "Sent.",
  cancel: "Cancelled. It won't be sent.",
  unchanged: "That message already changed. Here's where it is now.",
  rules: "Saved. New messages follow these settings.",
  retry: "Back in line. It goes out as soon as sending is connected.",
};

const FILTERS = [
  { key: "open", label: "Waiting", statuses: ["waiting_approval", "ready", "needs_setup"] },
  { key: "approve", label: "Needs OK", statuses: ["waiting_approval"] },
  { key: "setup", label: "Needs setup", statuses: ["needs_setup"] },
  { key: "failed", label: "Failed", statuses: ["failed"] },
  { key: "sent", label: "Sent", statuses: ["sent"] },
  { key: "cancelled", label: "Not sent", statuses: ["cancelled"] },
] as const;

/** Where to fix what a stuck message is missing. */
function fixLink(reason: string): { href: string; label: string } | null {
  if (/supplier rep/i.test(reason)) return { href: "/settings/pricing#reps", label: "Add the supplier rep" };
  if (/homeowner/i.test(reason)) return { href: "/", label: "Open the job to add it" };
  if (/install calendar|open days|calendar/i.test(reason)) return { href: "/calendar", label: "Open the calendar" };
  if (/carrier/i.test(reason)) return { href: "/settings/carriers", label: "Add the carrier email" };
  return null;
}

export default async function OutboxPage({ searchParams }: Props) {
  const user = await requireUser();
  if (!can(user.role, "outbox.approve")) redirect("/");
  const query = await searchParams;
  const filter = FILTERS.find((f) => f.key === query.show) ?? FILTERS[0];
  const [branding, shown, rules, summary, mailbox] = await Promise.all([
    tenantBranding(user.tenantId),
    inDivision(user, (tx) => listOutbox(tx, { statuses: filter.statuses })),
    inDivision(user, (tx) => getSendRules(tx)),
    inDivision(user, (tx) => outboxSummary(tx)),
    inDivision(user, (tx) => currentMailbox(tx)),
  ]);
  // Anyone on the team who signs in with their work email sends their own emails from that address.
  const teamSends = await db().platform((tx) =>
    tx.one(
      `SELECT 1 FROM user_identities i JOIN memberships m ON m.user_id = i.user_id AND m.tenant_id = $1 AND m.status = 'active'
        WHERE i.unlinked_at IS NULL AND i.blocked_at IS NULL AND i.can_send LIMIT 1`,
      [user.tenantId],
    ),
  );
  const canSet = can(user.role, "settings.manage");
  const count: Record<string, number> = {
    open: summary.waiting + summary.ready + summary.needsSetup,
    approve: summary.waiting,
    setup: summary.needsSetup,
    failed: summary.failed,
    sent: summary.sent,
    cancelled: summary.cancelled,
  };

  return (
    <Shell user={user} branding={branding} section="outbox" title="Outbox">
      {query.m && DONE[query.m] && <p className="notice notice-ok">{DONE[query.m]}</p>}
      {query.m === "unsent" && (
        <p className="notice notice-error" role="alert">
          Not sent. {query.why ?? "Try again in a minute."}
        </p>
      )}
      {mailbox ? (
        <p className="notice notice-ok">
          Email goes out from <strong>{mailbox.email}</strong> once it&apos;s approved
          {teamSends ? ", or from the address of the person who wrote it when they sign in with their work email" : ""}.
          Texting isn&apos;t connected yet, so texts wait here.
        </p>
      ) : (
        <p className="notice notice-warn">
          Email isn&apos;t connected, so every message waits here.{" "}
          {canSet ? (
            <a href="/settings/email">Connect Gmail or Outlook</a>
          ) : (
            "Ask the owner to connect Gmail or Outlook"
          )}{" "}
          to send email for free from your own address. Texting isn&apos;t connected yet.
        </p>
      )}
      {query.m === "recheck" && (
        <p className="notice notice-ok">
          {query.n && query.n !== "0"
            ? `Checked. ${query.n} ${query.n === "1" ? "message" : "messages"} found what ${query.n === "1" ? "it was" : "they were"} missing.`
            : "Checked. Nothing new was filled in yet."}
        </p>
      )}
      <div className="books-tiles">
        <a className="books-tile dash-tile-link" href="/outbox?show=approve">
          <span>Needs your OK</span>
          <strong>{summary.waiting}</strong>
          {summary.oldestWaitingHours !== null && (
            <small className="muted">
              Oldest{" "}
              {summary.oldestWaitingHours < 24
                ? `${summary.oldestWaitingHours} h`
                : `${Math.floor(summary.oldestWaitingHours / 24)} days`}
            </small>
          )}
        </a>
        <a className="books-tile dash-tile-link" href="/outbox?show=setup">
          <span>Needs setup</span>
          <strong>{summary.needsSetup}</strong>
        </a>
        <a className="books-tile dash-tile-link" href="/outbox?show=open">
          <span>Ready to go</span>
          <strong>{summary.ready}</strong>
          <small className="muted">When sending is on</small>
        </a>
        <a className="books-tile dash-tile-link" href="/outbox?show=failed">
          <span>Failed</span>
          <strong>{summary.failed}</strong>
        </a>
      </div>
      {summary.setupReasons.length > 0 && (
        <section className="panel">
          <h2 className="section-title">What&apos;s holding messages up</h2>
          <ul className="tight setup-reasons">
            {summary.setupReasons.map((r) => {
              const fix = fixLink(r.reason);
              return (
                <li key={r.reason}>
                  <strong>{r.count}</strong> · {r.reason}
                  {fix && (
                    <>
                      {" "}
                      <a href={fix.href}>{fix.label}</a>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
          <form method="post" action="/api/outbox">
            <input type="hidden" name="decision" value="recheck" />
            <input type="hidden" name="back" value="/outbox?show=setup" />
            <button className="btn btn-sm btn-quiet" type="submit">
              Check again
            </button>
          </form>
        </section>
      )}
      <div className="seg seg-scroll" role="group" aria-label="Show">
        {FILTERS.map((f) => (
          <a key={f.key} href={`/outbox?show=${f.key}`} aria-current={filter.key === f.key ? "true" : undefined}>
            {f.label} ({count[f.key]})
          </a>
        ))}
      </div>
      {summary.waiting + summary.ready + summary.needsSetup + summary.failed + summary.sent + summary.cancelled ===
      0 ? (
        <div className="empty">
          <strong>No messages</strong>
          When a job is sold, the purchase order and the messages to your supplier and homeowner show up here.
        </div>
      ) : (
        <section className="panel">
          {shown.length === 0 ? (
            <p className="muted">Nothing here.</p>
          ) : (
            <OutboxList
              items={shown}
              canDecide
              back={`/outbox?show=${filter.key}`}
              showJob
              canSendEmail={mailbox !== null || teamSends !== null}
            />
          )}
          {shown.length >= 200 && <p className="small muted">Showing the newest 200.</p>}
        </section>
      )}
      {canSet && (
        <section className="panel" id="rules">
          <h2 className="section-title">When messages go out</h2>
          <p className="muted small">
            For each kind of message: send it as soon as it&apos;s ready, or hold it here until someone approves it.
          </p>
          <form className="rules-form" method="post" action="/api/settings/send-rules">
            {RULES.map((r) => (
              <fieldset key={r.key} className="rule-row">
                <legend>
                  <strong>{r.label}</strong>
                  <span className="muted small">{r.help}</span>
                </legend>
                <label className="seg-option">
                  <input type="radio" name={r.key} value="auto" defaultChecked={rules[r.key] === "auto"} /> Send
                  automatically
                </label>
                <label className="seg-option">
                  <input type="radio" name={r.key} value="approve" defaultChecked={rules[r.key] === "approve"} /> Wait
                  for my OK
                </label>
              </fieldset>
            ))}
            <div className="form-actions">
              <button className="btn btn-primary btn-sm" type="submit">
                Save
              </button>
            </div>
          </form>
        </section>
      )}
    </Shell>
  );
}

const RULES = [
  {
    key: "homeowner_install_dates",
    label: "Install dates to the homeowner",
    help: "The three open dates and their link, right after a sale.",
  },
  { key: "supplier_po", label: "Purchase order to the supplier", help: "The material order, by email to your rep." },
  { key: "supplier_rep_notice", label: "Text to the supplier rep", help: "A heads-up that a new order is coming." },
  {
    key: "homeowner_invoice",
    label: "Final invoice to the homeowner",
    help: "The balance due and a link to the invoice, when the job moves to Invoiced.",
  },
  {
    key: "carrier_completion",
    label: "Certificate of completion to the carrier",
    help: "The signed certificate, to the carrier's claims email, when you tap Send on the job.",
  },
] as const;
