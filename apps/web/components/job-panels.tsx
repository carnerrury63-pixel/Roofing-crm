import type { SavedMeasurement, SavedQuote } from "@reroof/db";
import { formatDollars } from "@reroof/workflow";

const FIELDS = [
  { key: "squares", label: "Roof area", unit: "squares", hint: "1 square = 100 sq ft", required: true },
  { key: "pitch", label: "Main pitch", unit: "/12", hint: "Like 6 or 6/12", required: true },
  { key: "eave", label: "Eaves", unit: "ft" },
  { key: "rake", label: "Rakes", unit: "ft" },
  { key: "ridge", label: "Ridges", unit: "ft" },
  { key: "hip", label: "Hips", unit: "ft" },
  { key: "valley", label: "Valleys", unit: "ft" },
  { key: "penetrations", label: "Pipes / penetrations", unit: "" },
  { key: "layers", label: "Layers to tear off", unit: "", hint: "1 if blank" },
  { key: "decking", label: "Decking sheets", unit: "" },
] as const;

type Values = Record<string, string>;

function fromSaved(m: SavedMeasurement | null): Values {
  if (m === null) return {};
  return {
    squares: String(m.squares),
    pitch: m.pitch,
    eave: String(m.eaveFt),
    rake: String(m.rakeFt),
    ridge: String(m.ridgeFt),
    hip: String(m.hipFt),
    valley: String(m.valleyFt),
    penetrations: String(m.penetrations),
    layers: String(m.layers),
    decking: String(m.deckingSheets),
    source: m.source,
  };
}

function when(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

export function MeasurementPanel({
  jobId,
  measurement,
  editable,
  canCheck,
  errors,
  typed,
  timeZone,
}: {
  jobId: string;
  measurement: SavedMeasurement | null;
  editable: boolean;
  canCheck: boolean;
  errors: Record<string, string>;
  typed: Values | null;
  timeZone: string;
}) {
  const values = typed ?? fromSaved(measurement);
  const formOpen = measurement === null || typed !== null;
  const form = (
    <form className="measure-form" method="post" action={`/api/jobs/${jobId}/measurement`}>
      <div className="measure-grid">
        {FIELDS.map((f) => (
          <label key={f.key}>
            {f.label}
            <span className="unit-input">
              <input
                name={f.key}
                inputMode="decimal"
                maxLength={12}
                defaultValue={values[f.key] ?? ""}
                required={"required" in f && f.required}
                aria-invalid={errors[f.key] ? true : undefined}
              />
              {f.unit && <span className="unit">{f.unit}</span>}
            </span>
            {errors[f.key] ? (
              <span className="field-error">{errors[f.key]}</span>
            ) : (
              "hint" in f && <span className="hint">{f.hint}</span>
            )}
          </label>
        ))}
        <label className="span-2">
          Where the numbers came from <span className="hint">optional</span>
          <input
            name="source"
            maxLength={80}
            placeholder="Paid report, tape measure…"
            defaultValue={values.source ?? ""}
          />
        </label>
      </div>
      <div className="form-actions">
        <button className="btn btn-primary btn-sm" type="submit">
          {measurement === null ? "Save measurement" : "Save as new measurement"}
        </button>
      </div>
    </form>
  );

  return (
    <section className="panel span-all" id="measurement">
      <div className="panel-head">
        <h2 className="section-title">Roof measurement</h2>
        {measurement !== null &&
          (measurement.checkedAt ? (
            <span className="status-ok small">
              Checked by {measurement.checkedByName ?? "the office"} · {when(measurement.checkedAt, timeZone)}
            </span>
          ) : (
            <span className="status-wait small">Waiting for the office check</span>
          ))}
      </div>

      {measurement === null && !editable && <p className="muted">No measurement yet.</p>}
      {measurement !== null && (
        <>
          <dl className="numbers">
            <div>
              <dt>Area</dt>
              <dd>{measurement.squares} sq</dd>
            </div>
            <div>
              <dt>Pitch</dt>
              <dd>{measurement.pitch}</dd>
            </div>
            <div>
              <dt>Eaves</dt>
              <dd>{measurement.eaveFt} ft</dd>
            </div>
            <div>
              <dt>Rakes</dt>
              <dd>{measurement.rakeFt} ft</dd>
            </div>
            <div>
              <dt>Ridges</dt>
              <dd>{measurement.ridgeFt} ft</dd>
            </div>
            <div>
              <dt>Hips</dt>
              <dd>{measurement.hipFt} ft</dd>
            </div>
            <div>
              <dt>Valleys</dt>
              <dd>{measurement.valleyFt} ft</dd>
            </div>
            <div>
              <dt>Pipes</dt>
              <dd>{measurement.penetrations}</dd>
            </div>
            <div>
              <dt>Layers</dt>
              <dd>{measurement.layers}</dd>
            </div>
            <div>
              <dt>Decking</dt>
              <dd>{measurement.deckingSheets} sheets</dd>
            </div>
          </dl>
          <p className="muted small">
            Entered {when(measurement.enteredAt, timeZone)}
            {measurement.enteredByName ? ` by ${measurement.enteredByName}` : ""}
            {measurement.source ? ` · ${measurement.source}` : ""}
          </p>
          {measurement.checkedAt === null && canCheck && (
            <form className="check-row" method="post" action={`/api/jobs/${jobId}/measurement/check`}>
              <input type="hidden" name="measurement" value={measurement.id} />
              <span className="small">Compare these numbers with the report, then confirm.</span>
              <button className="btn btn-sm btn-primary" type="submit">
                The numbers match the report
              </button>
            </form>
          )}
          {measurement.checkedAt === null && !canCheck && (
            <p className="muted small">The office checks the numbers before the quote can be built.</p>
          )}
        </>
      )}

      {editable &&
        (formOpen ? (
          form
        ) : (
          <details className="redo">
            <summary>Fix or replace the measurement</summary>
            {form}
          </details>
        ))}
    </section>
  );
}

export function QuotePanel({
  jobId,
  quote,
  stale,
  canQuote,
  showPrices,
  showCosts,
  problems,
  timeZone,
}: {
  jobId: string;
  quote: SavedQuote | null;
  stale: boolean;
  canQuote: boolean;
  showPrices: boolean;
  showCosts: boolean;
  problems: string[];
  timeZone: string;
}) {
  return (
    <section className="panel span-all" id="quote">
      <div className="panel-head">
        <h2 className="section-title">Quote</h2>
        {quote && (
          <span className="muted small">
            {when(quote.createdAt, timeZone)} · {quote.priceListName}
          </span>
        )}
      </div>
      {problems.length > 0 && (
        <div className="notice notice-error" role="alert">
          Can&apos;t build the quote yet:
          <ul className="tight">
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
      )}
      {quote === null && problems.length === 0 && (
        <p className="muted">No quote yet. It&apos;s built from the checked measurement and your price list.</p>
      )}
      {quote !== null && stale && (
        <p className="notice notice-warn">The measurement changed since this quote. Build it again.</p>
      )}
      {quote !== null && showPrices && (
        <div className="options">
          {quote.options.map((o, i) => (
            <article key={o.key} className={`option ${i === quote.options.length - 1 ? "option-top" : ""}`}>
              <header>
                <h3>{o.label}</h3>
                <span className="muted small">{o.warranty}</span>
              </header>
              <p className="option-price mono">{formatDollars(o.priceCents)}</p>
              <dl className="option-facts">
                <dt>Deposit</dt>
                <dd className="mono">{formatDollars(o.depositCents)}</dd>
                <dt>Financed</dt>
                <dd className="mono">
                  {formatDollars(o.financePriceCents)} · {formatDollars(o.financeDownCents)} down
                </dd>
                <dt>Order</dt>
                <dd>{o.orderSquares} squares with waste</dd>
              </dl>
              {showCosts && (
                <details className="costs">
                  <summary>Costs and margin</summary>
                  <dl className="option-facts">
                    <dt>Materials</dt>
                    <dd className="mono">{formatDollars(o.materialCents)}</dd>
                    <dt>Tax</dt>
                    <dd className="mono">{formatDollars(o.taxCents)}</dd>
                    <dt>Labor</dt>
                    <dd className="mono">{formatDollars(o.laborCents)}</dd>
                    <dt>Delivery, dump, PM</dt>
                    <dd className="mono">{formatDollars(o.deliveryCents + o.dumpCents + o.projectManagementCents)}</dd>
                    <dt>Commission + override</dt>
                    <dd className="mono">{formatDollars(o.commissionCents + o.overrideCents)}</dd>
                    <dt>Gross profit</dt>
                    <dd className="mono">
                      {formatDollars(o.gpCents)} ({Math.round((o.gpCents / o.priceCents) * 100)}%)
                    </dd>
                  </dl>
                  <table className="lines">
                    <thead>
                      <tr>
                        <th>Item #</th>
                        <th>Description</th>
                        <th className="num">Qty</th>
                        <th className="num">Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {o.materialLines.map((l) => (
                        <tr key={l.role}>
                          <td className="mono">{l.itemNumber}</td>
                          <td>{l.description}</td>
                          <td className="num mono">
                            {l.quantity} {l.uom}
                          </td>
                          <td className="num mono">{formatDollars(l.extendedCents)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </details>
              )}
            </article>
          ))}
        </div>
      )}
      {canQuote && (
        <form method="post" action={`/api/jobs/${jobId}/quote`} className="form-actions">
          <button className="btn btn-primary btn-sm" type="submit">
            {quote === null ? "Build quote" : "Build again"}
          </button>
        </form>
      )}
    </section>
  );
}
