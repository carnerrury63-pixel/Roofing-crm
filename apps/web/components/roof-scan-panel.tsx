import type { RoofScan } from "@reroof/db";
import { PIN_TILES, type FoundBuilding, type ScanReport, type XY } from "@reroof/roof";
import { EDGE_STYLE, feetInches, fitRoof, pathOf, wholeNumber } from "@/lib/roof-drawing";
import { RoofPinPicker } from "./roof-pin-picker";
import { RoofScanRefresh } from "./roof-scan-refresh";

const START_PROBLEMS: Record<string, string> = {
  address: "This job needs a full street address before its roof can be measured.",
  limit: "Your company has reached today's limit of automatic measurements. Try again tomorrow.",
};

function Diagram({ building }: { building: FoundBuilding }) {
  const { roof } = building;
  const [W, H] = [640, 420];
  const at = fitRoof(roof, W, H, 34);
  const used = [...new Set(roof.edges.map((e) => e.kind))];
  // Longest edges get their label first; one that would land on another is left to the report's tables.
  const taken: [number, number, number, number][] = [];
  const free = (x: number, y: number, w: number, h: number) => {
    const b: [number, number, number, number] = [x - w / 2, y - h / 2, x + w / 2, y + h / 2];
    if (taken.some((t) => b[0] < t[2] && b[2] > t[0] && b[1] < t[3] && b[3] > t[1])) return false;
    taken.push(b);
    return true;
  };
  const labeled = new Set(
    [...roof.edges]
      .sort((a, b) => b.lengthFt - a.lengthFt)
      .filter((e) => {
        const [a, b] = [at(e.from), at(e.to)];
        const [dx, dy] = [Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])];
        const upright = dy > dx;
        return (
          Math.hypot(dx, dy) > 38 && free((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, upright ? 18 : 42, upright ? 42 : 18)
        );
      }),
  );
  const named = new Set(
    roof.facets.filter((f) => {
      const [x, y] = at(f.label);
      return free(x, y - 4, 56, 16);
    }),
  );
  return (
    <figure className="roof-figure">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Roof diagram, north up, with the length of each edge">
        {roof.facets.map((f) => {
          const [x, y] = at(f.label);
          return (
            <g key={f.id}>
              <path d={pathOf(f.outline.map(at))} className="roof-facet" />
              {named.has(f) && (
                <text x={x} y={y} className="roof-facet-label">
                  {f.id} · {Math.round(f.pitch)}/12
                </text>
              )}
            </g>
          );
        })}
        {roof.edges.map((e, i) => {
          const [a, b] = [at(e.from), at(e.to)];
          const style = EDGE_STYLE[e.kind];
          let turn = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
          if (turn > 90 || turn < -90) turn += 180;
          const [mx, my] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
          return (
            <g key={i}>
              <line
                x1={a[0]}
                y1={a[1]}
                x2={b[0]}
                y2={b[1]}
                stroke={style.color}
                strokeWidth={3}
                strokeLinecap="round"
                strokeDasharray={style.dash?.join(" ")}
              />
              {labeled.has(e) && (
                <text transform={`translate(${mx} ${my}) rotate(${turn})`} dy={-6} className="roof-edge-label">
                  {feetInches(e.lengthFt)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      <figcaption className="roof-legend">
        {used.map((k) => (
          <span key={k}>
            <i style={{ background: EDGE_STYLE[k].color }} /> {EDGE_STYLE[k].label} {wholeNumber(roof.lengthsFt[k])} ft
          </span>
        ))}
      </figcaption>
    </figure>
  );
}

/** The aerial photo with every roof found on it, so a person can point at the right one. */
function Overview({ jobId, scan, report }: { jobId: string; scan: RoofScan; report: ScanReport }) {
  const R = report.photoRadius;
  const size = 900;
  const [sx, sy] = [report.photoShift?.x ?? 0, report.photoShift?.y ?? 0];
  const at = ([x, y]: XY): XY => [((x + sx + R) / (2 * R)) * size, ((R - y - sy) / (2 * R)) * size];
  const all = report.buildings.flatMap((b) => b.roof.outline.map(at));
  const [xs, ys] = [all.map((p) => p[0]), all.map((p) => p[1])];
  const side = Math.min(size, Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) + 90);
  const place = (v: number[]) => Math.max(0, Math.min(size - side, (Math.min(...v) + Math.max(...v)) / 2 - side / 2));
  return (
    <svg
      className="roof-photo"
      viewBox={`${place(xs)} ${place(ys)} ${side} ${side}`}
      role="img"
      aria-label="Aerial photo with each roof found numbered"
    >
      <image href={`/api/jobs/${jobId}/roof-scan/${scan.id}/photo?of=result`} width={size} height={size} />
      {report.buildings.map((b) => {
        const points = b.roof.outline.map(at);
        const cx = points.reduce((s, p) => s + p[0], 0) / points.length;
        const cy = points.reduce((s, p) => s + p[1], 0) / points.length;
        return (
          <g key={b.number}>
            <path d={pathOf(points)} className="roof-found" vectorEffect="non-scaling-stroke" />
            {report.buildings.length > 1 && (
              <>
                <circle cx={cx} cy={cy} r={side / 26} className="roof-pin" />
                <text x={cx} y={cy} fontSize={side / 20} className="roof-pin-text">
                  {b.number}
                </text>
              </>
            )}
          </g>
        );
      })}
    </svg>
  );
}

export function RoofScanPanel({
  jobId,
  scan,
  editable,
  startProblem,
}: {
  jobId: string;
  scan: RoofScan | null;
  editable: boolean;
  startProblem: string | null;
}) {
  if (scan === null && !editable) return null;
  const report = scan?.report ?? null;
  const start = (label: string, quiet = false) =>
    editable && (
      <form method="post" action={`/api/jobs/${jobId}/roof-scan`}>
        <button className={`btn btn-sm ${quiet ? "btn-quiet" : "btn-primary"}`} type="submit">
          {label}
        </button>
      </form>
    );
  return (
    <section className="panel span-all" id="roof-scan">
      <div className="panel-head">
        <h2 className="section-title">Automatic measurement</h2>
        <span className="status-wait small">In testing: check every number</span>
      </div>
      {startProblem !== null && START_PROBLEMS[startProblem] && (
        <p className="notice notice-error">{START_PROBLEMS[startProblem]}</p>
      )}

      {scan === null && (
        <>
          <p className="muted small">
            Measures the roof at this job&apos;s address from the government&apos;s free laser scans. It hasn&apos;t
            been proven against enough tape-measured roofs yet, so don&apos;t order material from it alone.
          </p>
          {start("Measure this roof")}
        </>
      )}

      {scan?.status === "working" && (
        <>
          <p className="notice" role="status">
            {scan.located
              ? "Measuring the house you picked. This usually takes a minute or two. You can leave this page; the result will be here."
              : "Getting an aerial photo of the address. This takes a few seconds."}
          </p>
          <RoofScanRefresh />
        </>
      )}

      {scan?.status === "failed" && <p className="notice notice-error">{scan.problem}</p>}
      {scan?.status === "failed" && !scan.located && start("Try again")}
      {scan !== null && scan.located && (scan.status === "pin" || scan.status === "failed") && (
        <>
          <p>
            <strong>Which house?</strong> <span className="muted small">Address: {scan.address}</span>
          </p>
          {start("Start over", true)}
          {editable && (
            <RoofPinPicker
              key={scan.id}
              base={`/api/jobs/${jobId}/roof-scan/${scan.id}`}
              radius={scan.located.photoRadius}
              tiles={PIN_TILES}
              found={scan.status === "pin" && scan.pin !== null}
              retry={scan.status === "failed"}
              start={scan.pin}
            />
          )}
        </>
      )}

      {scan !== null && report !== null && (
        <>
          <p className="small">
            {scan.pin
              ? "Here's the house you picked."
              : report.buildings.length === 1
                ? "One roof was found."
                : `${report.buildings.length} roofs were found. Open the right one.`}{" "}
            <span className="muted">
              {report.closestAddress
                ? `Listed address there: ${report.closestAddress}.`
                : `Address matched: ${report.matchedAddress}.`}{" "}
              Scan: {report.flownOn ? `flown ${report.flownOn}` : (report.surveyYear ?? "date unknown")}.
            </span>
          </p>
          {scan.hasPhoto && <Overview jobId={jobId} scan={scan} report={report} />}
          {scan.hasPhoto && (
            <p className="muted small">
              {report.photoShift
                ? "The photo is only for looking. We slid the outline to match it; the numbers come from the laser scan."
                : "The photo is only for looking and can sit a few feet off. The numbers come from the laser scan."}
            </p>
          )}
          {report.buildings.map((b) => (
            <details className="roof-building" key={b.number} open={(scan.picked ?? 1) === b.number}>
              <summary>
                <strong>{scan.pin ? "Roof" : `Roof ${b.number}`}</strong> {wholeNumber(b.roof.areaSqFt)} sq ft ·{" "}
                {b.roof.mainPitch}/12 · {b.roof.facets.length} {b.roof.facets.length === 1 ? "surface" : "surfaces"}
                {scan.picked === b.number && <span className="status-ok"> · picked</span>}
              </summary>
              <Diagram building={b} />
              {b.roof.grade === "insufficient" ? (
                <p className="notice notice-error">
                  There isn&apos;t enough clean data to measure this roof. Measure it by hand.
                </p>
              ) : (
                <p className="notice notice-warn">Needs a person&apos;s check before you quote or order.</p>
              )}
              <ul className="roof-flags small">
                {b.roof.flags.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
              <div className="form-actions">
                {editable && b.roof.grade !== "insufficient" && (
                  <form method="post" action={`/api/jobs/${jobId}/roof-scan/${scan.id}/use`}>
                    <input type="hidden" name="building" value={b.number} />
                    <button className="btn btn-primary btn-sm" type="submit">
                      {scan.pin ? "Use these numbers" : "This is the right roof"}
                    </button>
                  </form>
                )}
                <a
                  className="btn btn-quiet btn-sm"
                  href={`/api/jobs/${jobId}/roof-scan/${scan.id}/report?building=${b.number}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  Open the report
                </a>
              </div>
            </details>
          ))}
          <div className="redo">{start("Measure again", true)}</div>
        </>
      )}
    </section>
  );
}
