import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { can } from "@reroof/auth";
import { getClaim, getEstimateSettings, getRestorationPriceBook, listRoomScans } from "@reroof/db";
import { estimateRooms, insuranceTotals, parseRooms, ROOM_TYPE_LABELS, TRADE_LABELS, TRADES } from "@reroof/interior";
import { formatDollars } from "@reroof/workflow";
import { PrintButton } from "@/components/print-button";
import { mayOpenJob, todayIn, UUID } from "@/lib/jobs";
import { inDivision, requireUser, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Estimate", robots: { index: false, follow: false } };

const LONG = new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" });
const long = (d: string) => LONG.format(new Date(`${d}T12:00:00Z`));

/** The put-back estimate for the adjuster, room by room, ready to print or save as a PDF. */
export default async function EstimatePage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  if (!UUID.test(id) || user.division !== "restoration" || !can(user.role, "prices.view")) notFound();
  const data = await inDivision(user, async (tx) => {
    if (!(await mayOpenJob(tx, { userId: user.userId, canSeeAll: can(user.role, "jobs.view_all") }, id))) return null;
    const job = await tx.one<{
      customer_name: string;
      street: string;
      city: string;
      state: string;
      zip: string;
      job_number: number | null;
    }>(
      `SELECT c.name AS customer_name, p.street, p.city, p.state, p.zip, j.job_number
         FROM jobs j JOIN customers c ON c.id = j.customer_id JOIN properties p ON p.id = j.property_id WHERE j.id = $1`,
      [id],
    );
    if (job === null) return null;
    const tz =
      (await tx.one<{ time_zone: string }>("SELECT time_zone FROM tenant_settings"))?.time_zone ?? "America/Chicago";
    return {
      job,
      today: todayIn(tz),
      claim: await getClaim(tx, id),
      rooms: await listRoomScans(tx, id),
      book: await getRestorationPriceBook(tx),
      settings: await getEstimateSettings(tx),
    };
  });
  if (data === null) notFound();
  const { job, today, claim, rooms, book, settings } = data;
  const branding = await tenantBranding(user.tenantId);
  const parsed = parseRooms({
    rooms: rooms.map((r) => ({
      id: r.clientId,
      name: r.name,
      type: r.type,
      measurements: r.measurements,
      scopes: r.scopes,
    })),
  });
  const inputs = parsed.ok ? parsed.rooms : [];
  const estimate = inputs.length ? estimateRooms(inputs, book) : null;
  const totals = estimate ? insuranceTotals(estimate, settings) : null;

  return (
    <main className="ho">
      <div className="ho-card inv po-sheet estimate-sheet">
        <p className="no-print small">
          <a href={`/jobs/${id}`}>← Back to the job</a>
        </p>
        <header className="inv-head">
          {branding.logoUrl ? (
            <img className="inv-logo" src={branding.logoUrl} alt={branding.companyName} />
          ) : (
            <strong>{branding.companyName}</strong>
          )}
          <div className="inv-meta">
            <strong>Repair estimate</strong>
            <span>{long(today)}</span>
            {job.job_number !== null && <span>Job #{job.job_number}</span>}
          </div>
        </header>

        {book.placeholder && (
          <p className="po-void">DRAFT: sample prices. Set your Restoration prices before sending this.</p>
        )}

        <div className="est-parties">
          <div className="inv-to">
            <span className="muted small">Insured</span>
            <strong>{job.customer_name}</strong>
            <span>{job.street}</span>
            <span>
              {job.city}, {job.state} {job.zip}
            </span>
          </div>
          <div className="inv-to">
            <span className="muted small">Claim</span>
            <strong>{claim?.carrierName ?? "Carrier not entered"}</strong>
            {claim?.claimNumber && <span>Claim # {claim.claimNumber}</span>}
            {claim?.policyNumber && <span>Policy # {claim.policyNumber}</span>}
            {claim?.dateOfLoss && <span>Date of loss {long(claim.dateOfLoss)}</span>}
            {claim?.adjusterName && <span>Adjuster {claim.adjusterName}</span>}
          </div>
        </div>

        {estimate === null ? (
          <p>No rooms have been scanned for this job yet.</p>
        ) : (
          <>
            {inputs.map((r) => {
              const lines = estimate.lines.filter((l) => l.roomId === r.clientId);
              const m = r.measurements;
              return (
                <section key={r.clientId} className="est-room">
                  <h2 className="agr-h">
                    {r.name} <span className="muted small">· {ROOM_TYPE_LABELS[r.type]}</span>
                  </h2>
                  <p className="small muted">
                    {m.floorSqFt.toFixed(1)} sq ft floor · {m.wallGrossSqFt.toFixed(1)} sq ft walls ·{" "}
                    {m.ceilingHeightFt.toFixed(1)} ft ceiling · {m.perimeterFt.toFixed(1)} ft perimeter
                  </p>
                  {lines.length === 0 ? (
                    <p className="small">No work in this room.</p>
                  ) : (
                    <table className="inv-lines">
                      <thead>
                        <tr>
                          <th>Description</th>
                          <th className="num">Qty</th>
                          <th className="num">Unit price</th>
                          <th className="num">Total</th>
                        </tr>
                      </thead>
                      <tbody>
                        {lines.map((l, i) => (
                          <tr key={`${l.sku}-${i}`}>
                            <td>
                              {l.description}
                              <span className="muted small block">{l.basis}</span>
                            </td>
                            <td className="num">
                              {l.qty} {l.unit}
                            </td>
                            <td className="num">{formatDollars(Math.round(l.totalCents / l.qty))}</td>
                            <td className="num">{formatDollars(l.totalCents)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </section>
              );
            })}

            <h2 className="agr-h">Summary</h2>
            <table className="inv-lines">
              <tbody>
                {TRADES.filter((t) => estimate.byTrade[t] > 0).map((t) => (
                  <tr key={t}>
                    <td>{TRADE_LABELS[t]}</td>
                    <td className="num">{formatDollars(estimate.byTrade[t])}</td>
                  </tr>
                ))}
                {totals && (
                  <>
                    <tr>
                      <td>
                        <strong>Line item total</strong>
                      </td>
                      <td className="num">
                        <strong>{formatDollars(totals.lineTotalCents)}</strong>
                      </td>
                    </tr>
                    {totals.taxCents > 0 && (
                      <tr>
                        <td>Sales tax on materials ({settings.taxPct}%)</td>
                        <td className="num">{formatDollars(totals.taxCents)}</td>
                      </tr>
                    )}
                    {totals.overheadCents > 0 && (
                      <tr>
                        <td>Overhead ({settings.overheadPct}%)</td>
                        <td className="num">{formatDollars(totals.overheadCents)}</td>
                      </tr>
                    )}
                    {totals.profitCents > 0 && (
                      <tr>
                        <td>Profit ({settings.profitPct}%)</td>
                        <td className="num">{formatDollars(totals.profitCents)}</td>
                      </tr>
                    )}
                    <tr className="inv-total">
                      <td>Replacement cost value</td>
                      <td className="num">{formatDollars(totals.totalCents)}</td>
                    </tr>
                  </>
                )}
              </tbody>
            </table>
            {estimate.warnings.filter((w) => !w.startsWith("Sample prices")).length > 0 && (
              <ul className="small muted no-print">
                {estimate.warnings
                  .filter((w) => !w.startsWith("Sample prices"))
                  .map((w) => (
                    <li key={w}>{w}</li>
                  ))}
              </ul>
            )}
          </>
        )}
        <p className="inv-foot">
          Measurements taken on site with a LiDAR room scan. Quantities include standard waste. Prepared by{" "}
          {branding.companyName}.
        </p>
        <p className="no-print">
          <PrintButton />
        </p>
      </div>
    </main>
  );
}
