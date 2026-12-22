import { redirect } from "next/navigation";
import { can } from "@reroof/auth";
import { booksSummary, type BooksRow } from "@reroof/db";
import { formatDollars, STAGE_LABELS, type Stage } from "@reroof/workflow";
import { readErrors } from "@/components/onboarding";
import { Shell } from "@/components/shell";
import { todayIn } from "@/lib/jobs";
import { inDivision, requireUser, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";
type Props = { searchParams: Promise<Record<string, string | undefined>> };

const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** Rows drawn on the page; totals always cover every job, and the spreadsheet has them all. */
const SHOW = 200;

/** The money side: what was sold, what it cost, what's been collected, and commissions. */
export default async function BooksPage({ searchParams }: Props) {
  const user = await requireUser();
  if (!can(user.role, "books.view")) redirect("/");
  const query = await searchParams;
  const result = await inDivision(user, async (tx) => {
    const tz =
      (await tx.one<{ time_zone: string }>("SELECT time_zone FROM tenant_settings"))?.time_zone ?? "America/Chicago";
    const today = todayIn(tz);
    const year = today.slice(0, 4);
    const presets = {
      month: { from: `${today.slice(0, 7)}-01`, to: today, label: "This month" },
      year: { from: `${year}-01-01`, to: today, label: "This year" },
      last: { from: `${Number(year) - 1}-01-01`, to: `${Number(year) - 1}-12-31`, label: "Last year" },
    } as const;
    const preset = query.p === "month" || query.p === "last" ? query.p : "year";
    const custom = query.from && query.to && DATE.test(query.from) && DATE.test(query.to) && query.from <= query.to;
    const range = custom ? { from: query.from as string, to: query.to as string } : presets[preset];
    return { summary: await booksSummary(tx, range), range, presets, preset: custom ? null : preset, today };
  });
  const branding = await tenantBranding(user.tenantId);
  const { summary, range, presets, preset, today } = result;
  const margin = summary.revenueCents ? ((summary.profitCents / summary.revenueCents) * 100).toFixed(1) : "0.0";
  const canPay = can(user.role, "books.edit");
  const errors = readErrors(query.e);
  const reps = new Map<string, { name: string; earned: number; paid: number }>();
  for (const r of summary.rows) {
    if (!r.repId) continue;
    const cur = reps.get(r.repId) ?? { name: r.repName ?? "", earned: 0, paid: 0 };
    cur.earned += r.commissionCents;
    cur.paid += r.commissionPaidCents;
    reps.set(r.repId, cur);
  }
  const qs = new URLSearchParams({ from: range.from, to: range.to }).toString();

  return (
    <Shell
      user={user}
      branding={branding}
      section="books"
      title="Books"
      actions={
        <a className="btn btn-quiet btn-sm" href={`/api/books/export?${qs}`}>
          Download spreadsheet
        </a>
      }
    >
      <form className="books-range" action="/books">
        <div className="seg" role="group" aria-label="Period">
          {(Object.keys(presets) as (keyof typeof presets)[]).map((k) => (
            <a key={k} href={`/books?p=${k}`} aria-current={preset === k ? "true" : undefined}>
              {presets[k].label}
            </a>
          ))}
        </div>
        <label>
          From
          <input type="date" name="from" defaultValue={range.from} max={today} />
        </label>
        <label>
          To
          <input type="date" name="to" defaultValue={range.to} />
        </label>
        <button className="btn btn-sm btn-quiet" type="submit">
          Show
        </button>
      </form>
      {query.m === "paid" && <p className="notice notice-ok">Commission payment recorded.</p>}
      {errors.length > 0 && (
        <div className="notice notice-error" role="alert">
          <ul className="tight">
            {errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </div>
      )}
      <div className="books-tiles">
        <Tile label="Jobs sold" value={String(summary.jobs)} />
        <Tile label="Sold" value={formatDollars(summary.revenueCents)} />
        <Tile label="Costs" value={formatDollars(summary.costCents)} />
        <Tile label={`Profit (${margin}%)`} value={formatDollars(summary.profitCents)} />
        <Tile label="Collected" value={formatDollars(summary.collectedCents)} />
        <Tile label="Still owed to you" value={formatDollars(summary.outstandingCents)} />
        <Tile label="Commission owed" value={formatDollars(summary.commissionOwedCents)} />
      </div>
      {summary.rows.some((r) => r.estimatedCosts) && (
        <p className="small muted">
          Jobs marked &ldquo;planned&rdquo; still use the costs planned at the sale for something. Record real costs on
          the job page as invoices come in.
        </p>
      )}
      {summary.rows.length === 0 ? (
        <div className="empty">
          <strong>No jobs sold in this period</strong>
          Pick another period above.
        </div>
      ) : (
        <section className="panel books-table-wrap">
          <table className="lines">
            <thead>
              <tr>
                <th>Job</th>
                <th>Customer</th>
                <th>Stage</th>
                <th>Sold</th>
                <th className="num">Contract</th>
                <th className="num">Costs</th>
                <th className="num">Profit</th>
                <th className="num">Collected</th>
                <th className="num">Balance</th>
              </tr>
            </thead>
            <tbody>
              {summary.rows.slice(0, SHOW).map((r) => (
                <Row key={r.jobId} r={r} />
              ))}
            </tbody>
          </table>
          {summary.rows.length > SHOW && (
            <p className="small muted">
              Showing the newest {SHOW} of {summary.rows.length} jobs. The totals above include all of them; download
              the spreadsheet to see every job.
            </p>
          )}
        </section>
      )}
      {reps.size > 0 && (
        <section className="panel">
          <h2 className="section-title">Commissions</h2>
          <table className="lines">
            <thead>
              <tr>
                <th>Salesperson</th>
                <th className="num">Earned</th>
                <th className="num">Paid</th>
                <th className="num">Owed</th>
              </tr>
            </thead>
            <tbody>
              {[...reps.values()].map((r) => (
                <tr key={r.name}>
                  <td>{r.name}</td>
                  <td className="num mono">{formatDollars(r.earned)}</td>
                  <td className="num mono">{formatDollars(r.paid)}</td>
                  <td className="num mono">{formatDollars(Math.max(0, r.earned - r.paid))}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <table className="lines">
            <thead>
              <tr>
                <th>Job</th>
                <th>Salesperson</th>
                <th className="num">Commission</th>
                <th className="num">Paid</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {summary.rows
                .filter((r) => r.repId && r.commissionCents > r.commissionPaidCents)
                .slice(0, SHOW)
                .map((r) => {
                  const owed = Math.max(0, r.commissionCents - r.commissionPaidCents);
                  return (
                    <tr key={r.jobId}>
                      <td>
                        <a href={`/jobs/${r.jobId}`}>#{r.jobNumber}</a> {r.customerName}
                      </td>
                      <td>{r.repName}</td>
                      <td className="num mono">{formatDollars(r.commissionCents)}</td>
                      <td className="num mono">{formatDollars(r.commissionPaidCents)}</td>
                      <td className="num">
                        {owed === 0 ? (
                          <span className="status-ok small">Paid</span>
                        ) : (
                          canPay && (
                            <form className="pay-commission" method="post" action="/api/books">
                              <input type="hidden" name="job" value={r.jobId} />
                              <input type="hidden" name="back" value={`/books?${qs}`} />
                              <input
                                name="amount"
                                defaultValue={(owed / 100).toFixed(2)}
                                inputMode="decimal"
                                aria-label="Amount"
                              />
                              <input type="hidden" name="date" value={today} />
                              <button className="btn btn-sm btn-quiet" type="submit">
                                Mark paid
                              </button>
                            </form>
                          )
                        )}
                      </td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
        </section>
      )}
    </Shell>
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

function Row({ r }: { r: BooksRow }) {
  const margin = r.priceCents ? ((r.profitCents / r.priceCents) * 100).toFixed(1) : "0.0";
  return (
    <tr>
      <td>
        <a href={`/jobs/${r.jobId}#costing`}>#{r.jobNumber}</a>
      </td>
      <td>{r.customerName}</td>
      <td>{STAGE_LABELS[r.stage as Stage] ?? r.stage}</td>
      <td>{r.soldOn ?? ""}</td>
      <td className="num mono">{formatDollars(r.priceCents)}</td>
      <td className="num mono">
        {formatDollars(r.costCents)}
        {r.estimatedCosts && <span className="muted small"> planned</span>}
      </td>
      <td className={`num mono ${r.profitCents < 0 ? "status-bad" : ""}`}>
        {formatDollars(r.profitCents)} <span className="muted small">{margin}%</span>
      </td>
      <td className="num mono">{formatDollars(r.collectedCents)}</td>
      <td className="num mono">{formatDollars(r.balanceCents)}</td>
    </tr>
  );
}
