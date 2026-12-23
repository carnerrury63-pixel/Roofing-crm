import {
  estimateRooms,
  insuranceTotals,
  parseRooms,
  ROOM_TYPE_LABELS,
  TRADE_LABELS,
  TRADES,
  type InsuranceSettings,
  type PriceBook,
  type RoomInput,
} from "@reroof/interior";
import type { SavedRoom } from "@reroof/db";
import { formatDollars } from "@reroof/workflow";

const ft = (n: number) => `${Math.round(n * 10) / 10}`;

function workList(r: RoomInput): string[] {
  const s = r.scopes;
  const out: string[] = [];
  const paint = [s.paintWalls && "walls", s.paintCeiling && "ceiling", s.paintTrim && "trim"].filter(Boolean);
  if (paint.length) out.push(`Paint ${paint.join(", ")}`);
  if (s.drywall !== "none") out.push(s.drywall === "walls" ? "Drywall walls" : "Drywall walls + ceiling");
  if (s.flooring !== "none")
    out.push(s.flooring === "lvp" ? "LVP floor" : `${s.flooring[0]?.toUpperCase()}${s.flooring.slice(1)} floor`);
  if (s.baseboard) out.push("Baseboard");
  const tile = [s.tileFloor && "floor", s.tileBacksplash && "backsplash", s.tileShowerWallSqFt > 0 && "shower"].filter(
    Boolean,
  );
  if (tile.length) out.push(`Tile ${tile.join(", ")}`);
  if (s.replaceDoors > 0) out.push(`${s.replaceDoors} door${s.replaceDoors > 1 ? "s" : ""}`);
  return out;
}

/** Restoration job: the rooms sent from the iPhone scanner, and the estimate they add up to. */
export function RoomPanel({
  jobId,
  rooms,
  editable,
  showPrices,
  canSetUp,
  book,
  settings,
}: {
  jobId: string;
  rooms: SavedRoom[];
  editable: boolean;
  showPrices: boolean;
  canSetUp: boolean;
  /** The company's Restoration prices (sample prices where it hasn't set its own). */
  book: PriceBook;
  settings: InsuranceSettings;
}) {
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
  const savedId = new Map(rooms.map((r) => [r.clientId, r.id]));

  return (
    <>
      <section className="panel span-all" id="rooms" data-jump="Rooms">
        <div className="panel-head">
          <h2 className="section-title">Rooms</h2>
          <span className="muted small">{rooms.length === 0 ? "None yet" : `${rooms.length} scanned`}</span>
        </div>
        {rooms.length === 0 ? (
          <p className="muted small">
            Open the scanner app on an iPhone Pro, pick this job, and scan each room. Rooms show up here as soon as
            they&apos;re sent.
            {canSetUp && (
              <>
                {" "}
                First time? <a href="/settings/scanner">Set up the scanner app</a>.
              </>
            )}
          </p>
        ) : !parsed.ok ? (
          <p className="notice notice-error">A scanned room couldn&apos;t be read: {parsed.error}</p>
        ) : (
          <ul className="rooms">
            {inputs.map((r) => {
              const m = r.measurements;
              const total = estimate?.byRoom.find((b) => b.roomId === r.clientId)?.totalCents ?? 0;
              const work = workList(r);
              return (
                <li key={r.clientId} className="room">
                  <div className="room-top">
                    <span className="card-name">{r.name}</span>
                    <span className="pill">{ROOM_TYPE_LABELS[r.type]}</span>
                    {showPrices && total > 0 && <span className="mono room-total">{formatDollars(total)}</span>}
                  </div>
                  <div className="room-facts">
                    <span>
                      <b>{ft(m.floorSqFt)}</b> sq ft floor
                      {m.floorAreaEstimated && <em className="warn-inline"> (estimated)</em>}
                    </span>
                    <span>
                      <b>{ft(m.wallGrossSqFt)}</b> sq ft walls
                    </span>
                    <span>
                      <b>{ft(m.ceilingHeightFt)}</b> ft ceiling
                    </span>
                    <span>
                      <b>{m.doors.length}</b> door{m.doors.length === 1 ? "" : "s"}, <b>{m.windows.length}</b> window
                      {m.windows.length === 1 ? "" : "s"}
                    </span>
                    {m.cabinetRunFt > 0 && (
                      <span>
                        <b>{ft(m.cabinetRunFt)}</b> ft cabinets
                      </span>
                    )}
                  </div>
                  <div className="room-work">
                    {work.length ? (
                      work.map((w) => (
                        <span key={w} className="tag-plain">
                          {w}
                        </span>
                      ))
                    ) : (
                      <span className="muted small">No work picked yet</span>
                    )}
                  </div>
                  {editable && savedId.has(r.clientId) && (
                    <form method="post" action={`/api/jobs/${jobId}/rooms/${savedId.get(r.clientId)}/remove`}>
                      <button className="link-btn" type="submit">
                        Remove from estimate
                      </button>
                    </form>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {estimate && showPrices && (
        <section className="panel span-all" id="estimate" data-jump="Estimate">
          <div className="panel-head">
            <h2 className="section-title">Estimate</h2>
            <strong className="mono estimate-total">{formatDollars(totals?.totalCents ?? estimate.totalCents)}</strong>
          </div>
          {estimate.warnings.map((w) => (
            <p key={w} className={w.startsWith("Sample prices") ? "notice notice-error" : "warn small"}>
              {w}
            </p>
          ))}
          <dl className="trade-totals">
            {TRADES.filter((t) => estimate.byTrade[t] > 0).map((t) => (
              <div key={t}>
                <dt>{TRADE_LABELS[t]}</dt>
                <dd className="mono">{formatDollars(estimate.byTrade[t])}</dd>
              </div>
            ))}
          </dl>
          {totals && (
            <table className="lines estimate-sum">
              <tbody>
                <tr>
                  <td>Materials and labor</td>
                  <td className="num mono">{formatDollars(totals.lineTotalCents)}</td>
                </tr>
                {totals.taxCents > 0 && (
                  <tr>
                    <td>Sales tax on materials ({settings.taxPct}%)</td>
                    <td className="num mono">{formatDollars(totals.taxCents)}</td>
                  </tr>
                )}
                {totals.overheadCents > 0 && (
                  <tr>
                    <td>Overhead ({settings.overheadPct}%)</td>
                    <td className="num mono">{formatDollars(totals.overheadCents)}</td>
                  </tr>
                )}
                {totals.profitCents > 0 && (
                  <tr>
                    <td>Profit ({settings.profitPct}%)</td>
                    <td className="num mono">{formatDollars(totals.profitCents)}</td>
                  </tr>
                )}
                <tr className="estimate-sum-total">
                  <td>Replacement cost</td>
                  <td className="num mono">{formatDollars(totals.totalCents)}</td>
                </tr>
              </tbody>
            </table>
          )}
          <p className="estimate-links">
            <a className="btn btn-quiet btn-sm" href={`/jobs/${jobId}/estimate`} target="_blank" rel="noopener">
              Print or save as PDF for the adjuster
            </a>
            {canSetUp && <a href="/settings/restoration-prices">Set your prices</a>}
          </p>
          <details className="room-lines">
            <summary>Materials and quantities ({estimate.lines.length} lines)</summary>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Room</th>
                    <th>Item</th>
                    <th className="num">Qty</th>
                    <th className="num">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {estimate.lines.map((l, i) => (
                    <tr key={`${l.roomId}-${l.sku}-${i}`}>
                      <td>{l.roomName}</td>
                      <td>
                        {l.description}
                        <span className="muted small block">{l.basis}</span>
                      </td>
                      <td className="num mono">
                        {l.qty} {l.unit}
                      </td>
                      <td className="num mono">{formatDollars(l.totalCents)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </section>
      )}
    </>
  );
}
