import { redirect } from "next/navigation";
import { can } from "@reroof/auth";
import { getSendRules, listOutbox } from "@reroof/db";
import { OutboxList } from "@/components/job-panels";
import { Shell } from "@/components/shell";
import { inDivision, requireUser, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<Record<string, string | undefined>> };

const DONE: Record<string, string> = {
  approve: "Approved. It goes out as soon as sending is connected.",
  cancel: "Cancelled. It won't be sent.",
  unchanged: "That message already changed. Here's where it is now.",
  rules: "Saved. New messages follow these settings.",
};

export default async function OutboxPage({ searchParams }: Props) {
  const user = await requireUser();
  if (!can(user.role, "outbox.approve")) redirect("/");
  const query = await searchParams;
  const [branding, items, rules] = await Promise.all([
    tenantBranding(user.tenantId),
    inDivision(user, (tx) => listOutbox(tx)),
    inDivision(user, (tx) => getSendRules(tx)),
  ]);
  const canSet = can(user.role, "settings.manage");
  const open = items.filter((o) => ["waiting_approval", "ready", "needs_setup"].includes(o.status));
  const closed = items.filter((o) => !open.includes(o));

  return (
    <Shell user={user} branding={branding} section="outbox" title="Outbox">
      {query.m && DONE[query.m] && <p className="notice notice-ok">{DONE[query.m]}</p>}
      <p className="notice notice-warn">
        Nothing is being sent yet. Email and texting aren&apos;t connected, so every message waits here. Connecting them
        has a monthly cost, and I&apos;ll ask before turning them on.
      </p>
      {items.length === 0 ? (
        <div className="empty">
          <strong>No messages</strong>
          When a job is sold, the purchase order and the messages to your supplier and homeowner show up here.
        </div>
      ) : (
        <>
          <section className="panel">
            <h2 className="section-title">Waiting ({open.length})</h2>
            {open.length === 0 ? (
              <p className="muted">Nothing waiting.</p>
            ) : (
              <OutboxList items={open} canDecide back="/outbox" showJob />
            )}
          </section>
          {closed.length > 0 && (
            <section className="panel">
              <h2 className="section-title">Done</h2>
              <OutboxList items={closed} canDecide={false} back="/outbox" showJob />
            </section>
          )}
        </>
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
