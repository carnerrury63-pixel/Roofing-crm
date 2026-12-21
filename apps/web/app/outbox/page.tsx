import { redirect } from "next/navigation";
import { can } from "@reroof/auth";
import { listOutbox } from "@reroof/db";
import { OutboxList } from "@/components/job-panels";
import { Shell } from "@/components/shell";
import { db, requireUser, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<Record<string, string | undefined>> };

const DONE: Record<string, string> = {
  approve: "Approved. It goes out as soon as sending is connected.",
  cancel: "Cancelled. It won't be sent.",
  unchanged: "That message already changed. Here's where it is now.",
};

export default async function OutboxPage({ searchParams }: Props) {
  const user = await requireUser();
  if (!can(user.role, "outbox.approve")) redirect("/");
  const query = await searchParams;
  const [branding, items] = await Promise.all([
    tenantBranding(user.tenantId),
    db().withTenant(user.tenantId, (tx) => listOutbox(tx)),
  ]);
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
    </Shell>
  );
}
