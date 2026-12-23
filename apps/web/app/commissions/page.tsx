import { redirect } from "next/navigation";
import { can } from "@reroof/auth";
import { commissionPayouts, type PayoutJob, type PayoutStatus } from "@reroof/db";
import { formatDollars, PAY_POINT_LABELS, type CommissionPlan } from "@reroof/workflow";
import { readErrors } from "@/components/onboarding";
import { Shell } from "@/components/shell";
import { todayIn } from "@/lib/jobs";
import { inDivision, requireUser, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";

const STATUS: Record<PayoutStatus, { label: string; cls: string }> = {
  ready: { label: "Ready to pay", cls: "pay-ready" },
  waiting: { label: "Waiting", cls: "pay-waiting" },
  paid: { label: "Paid", cls: "pay-paid" },
  take_back: { label: "Take back", cls: "pay-back" },
};

function planSentence(plan: CommissionPlan): string {
  if (plan.payOn === "split") {
    return `Your company pays ${plan.split.firstPercent}% ${PAY_POINT_LABELS[plan.split.firstOn].toLowerCase()} and the rest ${PAY_POINT_LABELS[plan.split.restOn].toLowerCase()}.`;
  }
  return `Your company pays commission ${PAY_POINT_LABELS[plan.payOn].toLowerCase()}.`;
}
const longDay = (iso: string) =>
  new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }).format(
    new Date(`${iso}T12:00:00Z`),
  );

type Props = { searchParams: Promise<{ e?: string; m?: string; rep?: string; show?: string }> };

/** Commission payouts: what each salesperson can be paid now, what's waiting, what's paid, and any to take back. */
export default async function CommissionsPage({ searchParams }: Props) {
  const user = await requireUser();
  const seeAll = can(user.role, "commissions.view_all") || can(user.role, "books.view");
  if (!seeAll && !can(user.role, "commissions.view_own")) redirect("/");
  const query = await searchParams;
  const report = await inDivision(user, async (tx) => {
    const tz =
      (await tx.one<{ time_zone: string }>("SELECT time_zone FROM tenant_settings"))?.time_zone ?? "America/Chicago";
    const today = todayIn(tz);
    return { today, ...(await commissionPayouts(tx, seeAll ? { today } : { today, onlyRepId: user.userId })) };
  });
  const branding = await tenantBranding(user.tenantId);
  const canPay = can(user.role, "books.edit");
  const errors = readErrors(query.e);
  const showPaid = query.show === "paid";
  const reps = query.rep ? report.reps.filter((r) => r.repId === query.rep) : report.reps;
  const back = `/commissions${query.rep ? `?rep=${encodeURIComponent(query.rep)}` : ""}`;

  return (
    <Shell user={user} branding={branding} section="commissions" title={seeAll ? "Commissions" : "My commissions"}>
      {errors.length > 0 && (
        <div className="notice notice-error" role="alert">
          {errors.map((e) => (
            <p key={e}>{e}</p>
          ))}
        </div>
      )}
      {query.m === "paid" && <p className="notice notice-ok">Payment recorded.</p>}
      {query.m === "taken_back" && <p className="notice notice-ok">Marked as taken back.</p>}

      <div className="books-tiles">
        <Tile label={`Next payday · ${longDay(report.nextPayday)}`} value={formatDollars(report.totals.readyCents)} />
        <Tile label="Waiting on the homeowner" value={formatDollars(report.totals.waitingCents)} />
        <Tile label="Paid so far" value={formatDollars(report.totals.paidCents)} />
        {report.totals.takeBackCents > 0 && (
          <Tile label="To take back" value={formatDollars(report.totals.takeBackCents)} />
        )}
      </div>
      <p className="muted small">
        {planSentence(report.plan)} Change this under Company Settings, Commissions. A credit change order lowers the
        commission; a job cancelled after the sale earns none, so anything paid on it shows as "take back".
      </p>

      {seeAll && report.reps.length > 1 && (
        <section className="panel">
          <h2 className="section-title">By salesperson</h2>
          <table className="lines">
            <thead>
              <tr>
                <th>Salesperson</th>
                <th className="num">Earned</th>
                <th className="num">Paid</th>
                <th className="num">Next payday</th>
                <th className="num">Waiting</th>
                <th className="num">Take back</th>
              </tr>
            </thead>
            <tbody>
              {report.reps.map((r) => (
                <tr key={r.repId} aria-current={query.rep === r.repId ? "true" : undefined}>
                  <td>
                    <a href={`/commissions?rep=${r.repId}`}>{r.repName}</a>
                  </td>
                  <td className="num mono">{formatDollars(r.earnedCents)}</td>
                  <td className="num mono">{formatDollars(r.paidCents)}</td>
                  <td className="num mono">{formatDollars(r.readyCents)}</td>
                  <td className="num mono">{formatDollars(r.waitingCents)}</td>
                  <td className="num mono">{r.takeBackCents ? formatDollars(r.takeBackCents) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {query.rep && (
            <p className="small">
              <a href="/commissions">Show everyone</a>
            </p>
          )}
        </section>
      )}

      {reps.length === 0 && (
        <section className="panel">
          <p className="muted">No commission yet. It shows here once a job is sold.</p>
        </section>
      )}

      {reps.map((r) => {
        const jobs = r.jobs.filter((j) => showPaid || j.status !== "paid");
        const paidCount = r.jobs.length - r.jobs.filter((j) => j.status !== "paid").length;
        return (
          <section key={r.repId} className="panel">
            <div className="panel-head">
              <h2 className="section-title">{r.repName}</h2>
              <span className="muted small">
                <strong className="payday-est">{formatDollars(r.readyCents)}</strong> estimated for{" "}
                {longDay(report.nextPayday)} · {formatDollars(r.waitingCents)} still waiting
              </span>
            </div>
            {jobs.length === 0 ? (
              <p className="muted small">Nothing owed right now.</p>
            ) : (
              <table className="lines payout-table">
                <thead>
                  <tr>
                    <th>Job</th>
                    <th>Status</th>
                    <th className="num">Earned</th>
                    <th className="num">Paid</th>
                    <th className="num">Left</th>
                    {canPay && <th />}
                  </tr>
                </thead>
                <tbody>
                  {jobs.map((j) => (
                    <JobRow key={j.jobId} j={j} canPay={canPay} back={back} today={report.today} />
                  ))}
                </tbody>
              </table>
            )}
            {paidCount > 0 && !showPaid && (
              <p className="small">
                <a href={`${back}${back.includes("?") ? "&" : "?"}show=paid`}>
                  Show {paidCount} paid job{paidCount === 1 ? "" : "s"}
                </a>
              </p>
            )}
          </section>
        );
      })}

      {report.recentPayments.length > 0 && (
        <section className="panel">
          <h2 className="section-title">Recent payments</h2>
          <table className="lines">
            <thead>
              <tr>
                <th>Paid on</th>
                {seeAll && <th>Salesperson</th>}
                <th>Job</th>
                <th className="num">Amount</th>
              </tr>
            </thead>
            <tbody>
              {report.recentPayments.map((p) => (
                <tr key={p.id}>
                  <td className="mono">{p.paidOn}</td>
                  {seeAll && <td>{p.repName}</td>}
                  <td>
                    <a href={`/jobs/${p.jobId}`}>#{p.jobNumber}</a> {p.customerName}
                  </td>
                  <td className="num mono">{formatDollars(p.amountCents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </Shell>
  );
}

function JobRow({ j, canPay, back, today }: { j: PayoutJob; canPay: boolean; back: string; today: string }) {
  const s = STATUS[j.status];
  return (
    <tr>
      <td>
        <a href={`/jobs/${j.jobId}`}>#{j.jobNumber}</a> {j.customerName}
      </td>
      <td>
        <span className={`pay-status ${s.cls}`}>{s.label}</span>
        {j.reason && <span className="muted small"> {j.reason}</span>}
      </td>
      <td className="num mono">{formatDollars(j.earnedCents)}</td>
      <td className="num mono">{formatDollars(j.paidCents)}</td>
      <td className="num mono">
        {formatDollars(j.balanceCents)}
        {j.status === "ready" && j.readyCents < j.balanceCents && (
          <small className="muted"> ({formatDollars(j.readyCents)} now)</small>
        )}
      </td>
      {canPay && (
        <td className="num">
          {j.status === "ready" && (
            <form className="pay-commission" method="post" action="/api/books">
              <input type="hidden" name="job" value={j.jobId} />
              <input type="hidden" name="back" value={back} />
              <input
                name="amount"
                defaultValue={(j.readyCents / 100).toFixed(2)}
                inputMode="decimal"
                aria-label="Amount"
              />
              <input type="hidden" name="date" value={today} />
              <button className="btn btn-sm btn-quiet" type="submit">
                Mark paid
              </button>
            </form>
          )}
          {j.status === "take_back" && (
            <form method="post" action="/api/books">
              <input type="hidden" name="job" value={j.jobId} />
              <input type="hidden" name="back" value={back} />
              <input type="hidden" name="action" value="take_back" />
              <button className="btn btn-sm btn-quiet" type="submit">
                Mark taken back
              </button>
            </form>
          )}
        </td>
      )}
    </tr>
  );
}

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <div className="books-tile">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}
