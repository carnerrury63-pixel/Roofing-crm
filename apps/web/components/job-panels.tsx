import { COLOR_ROLE_LABELS, dayLabel, PAYMENT_KINDS, PAYMENT_METHODS } from "@reroof/db";
import type {
  Agreement,
  ChangeOrder,
  ColorChoice,
  DocumentTemplate,
  InstallOffer,
  JobDocument,
  JobPayment,
  OutboxItem,
  PurchaseOrder,
  SavedMeasurement,
  SavedQuote,
} from "@reroof/db";
import { checkPrice } from "@reroof/pricing";
import { formatDollars, type ClaimMoney } from "@reroof/workflow";
import { MarkupButton } from "@/components/photo-report-bar";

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
  goodThrough = null,
  today = "",
  locked = false,
  email = null,
}: {
  jobId: string;
  quote: SavedQuote | null;
  stale: boolean;
  canQuote: boolean;
  showPrices: boolean;
  showCosts: boolean;
  problems: string[];
  timeZone: string;
  /** Last day the quote's prices hold (company time), or null if quotes don't expire. */
  goodThrough?: string | null;
  today?: string;
  /** Sold: the quote is the approved estimate and can't be rebuilt. */
  locked?: boolean;
  /** The Email quote form, when the quote can be emailed. */
  email?: React.ReactNode;
}) {
  const expired = !locked && quote !== null && goodThrough !== null && today > goodThrough;
  const longDay = (iso: string) =>
    new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(
      new Date(`${iso}T12:00:00Z`),
    );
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
          {problems.some((p) => p.includes("shingle options")) && (
            <form method="post" action="/api/settings/sample-catalog">
              <input type="hidden" name="next" value={`/jobs/${jobId}#quote`} />
              <button className="btn btn-primary btn-sm" type="submit">
                Set up the Highlander and Vista options now
              </button>
            </form>
          )}
        </div>
      )}
      {quote === null && problems.length === 0 && (
        <p className="muted">No quote yet. It&apos;s built from the checked measurement and your price list.</p>
      )}
      {quote !== null && stale && !locked && (
        <p className="notice notice-warn">The measurement changed since this quote. Build it again.</p>
      )}
      {quote !== null && locked && (
        <p className="small muted">
          Approved estimate. It&apos;s locked now that the job is sold; changes go through change orders.
        </p>
      )}
      {expired && goodThrough && (
        <p className="notice notice-warn">
          This quote expired after {longDay(goodThrough)}. Build it again so the prices are current before it&apos;s
          sold.
        </p>
      )}
      {quote !== null && !locked && !expired && goodThrough && (
        <p className="small muted">Prices good through {longDay(goodThrough)}.</p>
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
      {(canQuote || (quote !== null && showPrices)) && (
        <div className="form-actions">
          {quote !== null && showPrices && (
            <a className="btn btn-primary btn-sm" href={`/jobs/${jobId}/present`}>
              Present to homeowner
            </a>
          )}
          {canQuote && (
            <form method="post" action={`/api/jobs/${jobId}/quote`}>
              <button className={`btn btn-sm ${quote === null ? "btn-primary" : "btn-quiet"}`} type="submit">
                {quote === null ? "Build quote" : "Build again"}
              </button>
            </form>
          )}
        </div>
      )}
      {email}
    </section>
  );
}

const STATUS_LABELS: Record<string, string> = {
  waiting_approval: "Waiting for your OK",
  ready: "Ready to send",
  needs_setup: "Needs setup",
  sent: "Sent",
  failed: "Failed",
  cancelled: "Cancelled",
};
const KIND_LABELS: Record<string, string> = {
  homeowner_install_dates: "Install dates to homeowner",
  supplier_po: "Purchase order to supplier",
  homeowner_invoice: "Final invoice to homeowner",
  carrier_completion: "Certificate of completion to carrier",
  claim_correspondence: "Claim email to the adjuster or carrier",
  supplier_rep_notice: "Text to supplier rep",
  homeowner_work_schedule: "Tomorrow's schedule to homeowner",
  homeowner_quote: "Quote to homeowner",
  homeowner_contract: "Agreement to homeowner",
  homeowner_portal: "Portal link to homeowner",
  mail_test: "Test email",
};

export function OutboxList({
  items,
  canDecide,
  back,
  showJob,
  canSendEmail = false,
}: {
  items: OutboxItem[];
  canDecide: boolean;
  back: string;
  showJob: boolean;
  /** Gmail or Outlook is connected, so ready email can go out now. */
  canSendEmail?: boolean;
}) {
  return (
    <ul className="outbox">
      {items.map((o) => (
        <li key={o.id} className="out-item">
          <div className="out-head">
            <strong>{KIND_LABELS[o.kind] ?? o.kind}</strong>
            <span className={`out-status out-${o.status}`}>{STATUS_LABELS[o.status] ?? o.status}</span>
          </div>
          <p className="muted small">
            {showJob && o.jobId && (
              <>
                <a href={`/jobs/${o.jobId}`}>{o.jobLabel}</a> ·{" "}
              </>
            )}
            {o.channel === "sms" ? "Text" : "Email"} to {o.toName}
            {o.toAddress ? ` (${o.toAddress})` : ""}
            {o.fromAddress ? ` · from ${o.fromAddress}` : ""}
          </p>
          {o.reason && <p className="small out-reason">{o.reason}</p>}
          <details className="out-body">
            <summary>See the message</summary>
            {o.subject && <p className="small">Subject: {o.subject}</p>}
            <pre>{o.body}</pre>
          </details>
          {canDecide && o.status === "failed" && (
            <div className="out-actions">
              <form method="post" action="/api/outbox">
                <input type="hidden" name="id" value={o.id} />
                <input type="hidden" name="decision" value="retry" />
                <input type="hidden" name="back" value={back} />
                <button className="btn btn-sm btn-primary" type="submit">
                  Try again
                </button>
              </form>
              <form method="post" action="/api/outbox">
                <input type="hidden" name="id" value={o.id} />
                <input type="hidden" name="decision" value="cancel" />
                <input type="hidden" name="back" value={back} />
                <button className="btn btn-sm btn-quiet" type="submit">
                  Don&apos;t send
                </button>
              </form>
            </div>
          )}
          {canDecide && ["waiting_approval", "ready", "needs_setup"].includes(o.status) && (
            <div className="out-actions">
              {o.status === "ready" && o.channel === "email" && o.toAddress && canSendEmail && (
                <form method="post" action="/api/outbox">
                  <input type="hidden" name="id" value={o.id} />
                  <input type="hidden" name="decision" value="send" />
                  <input type="hidden" name="back" value={back} />
                  <button className="btn btn-sm btn-primary" type="submit">
                    Send now
                  </button>
                </form>
              )}
              {o.status === "waiting_approval" && (
                <form method="post" action="/api/outbox">
                  <input type="hidden" name="id" value={o.id} />
                  <input type="hidden" name="decision" value="approve" />
                  <input type="hidden" name="back" value={back} />
                  <button className="btn btn-sm btn-primary" type="submit">
                    Approve
                  </button>
                </form>
              )}
              <form method="post" action="/api/outbox">
                <input type="hidden" name="id" value={o.id} />
                <input type="hidden" name="decision" value="cancel" />
                <input type="hidden" name="back" value={back} />
                <button className="btn btn-sm btn-quiet" type="submit">
                  Don&apos;t send
                </button>
              </form>
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

const poName = (po: PurchaseOrder) => (po.revision > 0 ? `${po.poNumber}-R${po.revision}` : String(po.poNumber));

export function PurchaseOrderPanel({
  jobId,
  orders,
  showCosts,
  canEdit,
  problems = [],
}: {
  jobId: string;
  orders: PurchaseOrder[];
  showCosts: boolean;
  canEdit: boolean;
  problems?: string[];
}) {
  const open = orders.filter((o) => o.status === "open");
  const history = orders.filter((o) => o.status !== "open").reverse();
  return (
    <section className="panel span-all" id="orders">
      <h2 className="section-title">Material order</h2>
      {problems.length > 0 && (
        <div className="notice notice-error" role="alert">
          <ul className="tight">
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
      )}
      {open.length === 0 && <p className="muted">No open material order. Cancelled orders are listed below.</p>}
      {open.map((po) => (
        <div key={po.id} className="po">
          <p className="po-head">
            <strong>PO {poName(po)}</strong>
            <span className="muted small">
              {po.supplierName}
              {showCosts ? ` · ${formatDollars(po.totalCents)} before tax` : ""}
              {po.revision > 0 ? " · revised" : ""}
            </span>
            <a className="btn btn-quiet btn-sm" href={`/po/${po.id}`} target="_blank" rel="noopener">
              Print / PDF
            </a>
          </p>
          {po.note && <p className="small">Note: {po.note}</p>}
          <table className="lines">
            <thead>
              <tr>
                <th>Item #</th>
                <th>Description</th>
                <th className="num">Qty</th>
                {showCosts && <th className="num">Total</th>}
              </tr>
            </thead>
            <tbody>
              {po.lines.map((l, i) => (
                <tr key={`${l.role}-${i}`}>
                  <td className="mono">{l.itemNumber}</td>
                  <td>{l.description}</td>
                  <td className="num mono">
                    {l.quantity} {l.uom}
                  </td>
                  {showCosts && <td className="num mono">{formatDollars(l.extendedCents)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
          {canEdit && (
            <div className="po-actions">
              <details className="redo">
                <summary>Change the order</summary>
                <form method="post" action={`/api/jobs/${jobId}/purchase-orders`} className="stack po-edit">
                  <input type="hidden" name="po" value={po.id} />
                  <input type="hidden" name="action" value="revise" />
                  <p className="small muted">
                    Change a quantity, set it to 0 to remove a line, or fill in a blank row to add one. The supplier
                    gets a revised PO with the changes listed.
                  </p>
                  <div className="po-edit-rows">
                    <div className="po-edit-row po-edit-head" aria-hidden="true">
                      <span>Item #</span>
                      <span>Description</span>
                      <span>Qty</span>
                      <span>Unit</span>
                      <span>Price each</span>
                    </div>
                    {[...po.lines, ...Array.from({ length: 3 }, () => null)].map((l, i) => (
                      <div className="po-edit-row" key={i}>
                        <input type="hidden" name="role" value={l?.role ?? "extra"} />
                        <input name="item" aria-label="Item number" defaultValue={l?.itemNumber ?? ""} />
                        <input
                          name="desc"
                          aria-label="Description"
                          defaultValue={l?.description ?? ""}
                          placeholder={l ? "" : "Add a line"}
                        />
                        <input
                          name="qty"
                          aria-label="Quantity"
                          inputMode="decimal"
                          defaultValue={l ? String(l.quantity) : ""}
                        />
                        <input name="uom" aria-label="Unit" defaultValue={l?.uom ?? ""} placeholder="EA" />
                        <input
                          name="price"
                          aria-label="Price each"
                          inputMode="decimal"
                          defaultValue={l ? (l.unitCents / 100).toFixed(2) : ""}
                        />
                      </div>
                    ))}
                  </div>
                  <label>
                    Note to the supplier (optional)
                    <input name="note" maxLength={500} placeholder="e.g. Customer upgraded to ridge vent" />
                  </label>
                  <div className="form-actions">
                    <button className="btn btn-primary btn-sm" type="submit">
                      Send revised PO to the outbox
                    </button>
                  </div>
                </form>
              </details>
              <details className="redo">
                <summary>Cancel the order</summary>
                <form method="post" action={`/api/jobs/${jobId}/purchase-orders`} className="stack">
                  <input type="hidden" name="po" value={po.id} />
                  <input type="hidden" name="action" value="cancel" />
                  <label>
                    Why is it cancelled?
                    <input
                      name="reason"
                      required
                      minLength={5}
                      maxLength={300}
                      placeholder="e.g. Job postponed to spring"
                    />
                  </label>
                  <div className="form-actions">
                    <button className="btn btn-danger btn-sm" type="submit">
                      Cancel PO {poName(po)}
                    </button>
                  </div>
                </form>
              </details>
            </div>
          )}
        </div>
      ))}
      {history.length > 0 && (
        <details className="po-history">
          <summary className="small muted">Earlier versions ({history.length})</summary>
          <ul className="tight small">
            {history.map((po) => (
              <li key={po.id}>
                <a href={`/po/${po.id}`} target="_blank" rel="noopener">
                  PO {poName(po)}
                </a>{" "}
                · {po.status === "cancelled" ? `cancelled: ${po.cancelReason ?? ""}` : "replaced by a newer version"}
                {showCosts ? ` · ${formatDollars(po.totalCents)}` : ""}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

export function ChoicePanel({
  jobId,
  quote,
  colors,
  selectedKey,
  selections,
  signedOn,
  today,
  problems,
  soldPriceCents,
  canApproveBelowFloor,
  repDiscount = { mode: "floor", maxPct: 0 },
}: {
  jobId: string;
  soldPriceCents?: number | null;
  canApproveBelowFloor?: boolean;
  repDiscount?: { mode: "none" | "percent" | "floor"; maxPct: number };
  quote: SavedQuote;
  colors: Record<string, ColorChoice[]>;
  selectedKey: string | null;
  selections: Partial<Record<string, string>>;
  signedOn: string | null;
  today: string;
  problems: string[];
}) {
  const chosen = selectedKey ?? quote.options[quote.options.length - 1]?.key ?? "";
  // Show only the color picks for the option that's checked (no script needed).
  const css = quote.options
    .map((o) => `.choice:has(input[name="option"][value="${o.key}"]:checked) .colors-${o.key}{display:grid}`)
    .join("");
  return (
    <section className="panel span-all" id="choice">
      <h2 className="section-title">Homeowner&apos;s choice</h2>
      <style>{css}</style>
      {problems.length > 0 && (
        <div className="notice notice-error" role="alert">
          <ul className="tight">
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
      )}
      <form className="choice" method="post" action={`/api/jobs/${jobId}/selection`}>
        <div className="choice-options">
          {quote.options.map((o) => (
            <label key={o.key} className="seg-option choice-option">
              <input type="radio" name="option" value={o.key} defaultChecked={o.key === chosen} />
              <span>
                {o.label}
                <span className="muted small mono"> {formatDollars(o.priceCents)}</span>
              </span>
            </label>
          ))}
        </div>
        {quote.options.map((o) => (
          <div key={o.key} className={`colors colors-${o.key}`}>
            {(colors[o.key] ?? []).map((c) => (
              <label key={c.role}>
                {COLOR_ROLE_LABELS[c.role]}
                <select
                  name={`color_${o.key}_${c.role}`}
                  defaultValue={o.key === selectedKey ? (selections[c.role] ?? "") : ""}
                >
                  <option value="">
                    {c.role === "field"
                      ? "Pick a color…"
                      : c.role === "hipRidge"
                        ? "Match the shingle"
                        : "Same as quoted"}
                  </option>
                  {c.choices.map((x) => (
                    <option key={x.itemNumber} value={x.itemNumber}>
                      {x.description}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
        ))}
        <div className="sell-price">
          <label>
            Selling price <span className="hint">blank = the quoted price</span>
            <input
              name="price"
              inputMode="decimal"
              placeholder="Quoted price"
              defaultValue={
                soldPriceCents && quote.options.every((o) => o.priceCents !== soldPriceCents)
                  ? (soldPriceCents / 100).toFixed(2)
                  : ""
              }
              aria-describedby="floor-hint"
            />
          </label>
          <p id="floor-hint" className="hint small">
            {canApproveBelowFloor
              ? "Profit floor: "
              : repDiscount.mode === "none"
                ? "Discounts need an approver at your company. Profit floor: "
                : "Lowest you can sell for: "}
            {quote.options
              .map((o) => {
                const floor = checkPrice(o, quote.settings, o.priceCents).floorPriceCents;
                const lowest =
                  canApproveBelowFloor || repDiscount.mode === "none"
                    ? floor
                    : repDiscount.mode === "percent"
                      ? Math.max(floor, Math.ceil((o.priceCents * (100 - repDiscount.maxPct)) / 100 / 100) * 100)
                      : floor;
                return `${o.label} ${formatDollars(lowest)}`;
              })
              .join(" · ")}
          </p>
          {canApproveBelowFloor && (
            <label>
              Reason for a price under the floor <span className="hint">needed only when it&apos;s under</span>
              <input
                name="price_reason"
                maxLength={300}
                placeholder="Example: Matching a competitor bid; owner approved."
              />
            </label>
          )}
        </div>
        <label className="signed">
          Contract signed on <span className="hint">blank means today when you mark it Sold</span>
          <input type="date" name="signed" max={today} defaultValue={signedOn ?? ""} />
        </label>
        <div className="form-actions choice-actions">
          <button className="btn btn-primary" type="submit" name="sell" value="1">
            Save and mark Sold
          </button>
          <button className="btn btn-quiet btn-sm" type="submit">
            Save without selling yet
          </button>
        </div>
      </form>
    </section>
  );
}

export function InstallPanel({
  jobId,
  installDate,
  offer,
  link,
  canOffer,
  problem,
  children,
}: {
  jobId: string;
  installDate: string | null;
  offer: InstallOffer | null;
  link: string | null;
  canOffer: boolean;
  problem: string | null;
  children?: React.ReactNode;
}) {
  const live = offer !== null && !offer.cancelled && offer.pickedDay === null && offer.expiresAt.getTime() > Date.now();
  return (
    <section className="panel span-all" id="install">
      <div className="panel-head">
        <h2 className="section-title">Install date</h2>
        {installDate ? (
          <span className="status-ok small">{dayLabel(installDate)}</span>
        ) : (
          <span className="status-wait small">Not set</span>
        )}
      </div>
      {problem && (
        <p className="notice notice-error" role="alert">
          {problem}
        </p>
      )}
      {offer === null ? (
        <p className="muted">No dates offered yet.</p>
      ) : (
        <>
          <p className="small">
            {offer.pickedDay
              ? `The homeowner picked ${dayLabel(offer.pickedDay)}.`
              : live
                ? "Offered to the homeowner, waiting for their pick:"
                : offer.cancelled
                  ? "These dates were replaced."
                  : "These dates expired without a pick."}
          </p>
          <ul className="offer-dates">
            {offer.dates.map((d) => (
              <li key={d} className={d === offer.pickedDay ? "picked" : undefined}>
                {dayLabel(d)}
              </li>
            ))}
          </ul>
          {live && link && (
            <label className="copy-link">
              Homeowner&apos;s link: copy it and text it yourself until texting is connected
              <input readOnly value={link} />
            </label>
          )}
        </>
      )}
      {children}
      {canOffer && !offer?.pickedDay && (
        <form method="post" action={`/api/jobs/${jobId}/dates`} className="form-actions">
          <button className="btn btn-sm btn-quiet" type="submit">
            {offer ? "Send new dates" : "Offer install dates"}
          </button>
        </form>
      )}
    </section>
  );
}

export function CrewPicker({
  jobId,
  crews,
  crewId,
  problem,
}: {
  jobId: string;
  crews: { id: string; name: string; coi: string }[];
  crewId: string | null;
  problem: string | null;
}) {
  return (
    <form className="crew-pick" method="post" action={`/api/jobs/${jobId}/crew`}>
      <label>
        Crew
        <select name="crew" defaultValue={crewId ?? ""}>
          <option value="">No crew yet</option>
          {crews.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
              {c.coi === "expired" ? " (insurance expired)" : ""}
            </option>
          ))}
        </select>
      </label>
      <button className="btn btn-quiet btn-sm" type="submit">
        Save crew
      </button>
      {crews.length === 0 && (
        <span className="muted small">
          Add crews on the <a href="/crews">Crews</a> page.
        </span>
      )}
      {problem && <span className="field-error">{problem}</span>}
    </form>
  );
}

export function PaymentsPanel({
  jobId,
  payments,
  priceCents,
  depositNeededCents,
  canRecord,
  canRefund = false,
  overpayment = "confirm",
  problems,
  today,
  openForm = false,
}: {
  openForm?: boolean;
  jobId: string;
  payments: JobPayment[];
  priceCents: number | null;
  depositNeededCents: number | null;
  canRecord: boolean;
  canRefund?: boolean;
  overpayment?: "confirm" | "block";
  problems: string[];
  today: string;
}) {
  const received = payments.filter((p) => !p.voided).reduce((s, p) => s + p.amountCents, 0);
  const deposits = payments.filter((p) => !p.voided && p.kind === "deposit").reduce((s, p) => s + p.amountCents, 0);
  return (
    <section className="panel span-all" id="payments">
      <div className="panel-head">
        <h2 className="section-title">Payments</h2>
        <span className="muted small">
          {formatDollars(received)} received
          {priceCents !== null
            ? received > priceCents
              ? ` of ${formatDollars(priceCents)} · ${formatDollars(received - priceCents)} paid over; refund it`
              : ` of ${formatDollars(priceCents)} · ${formatDollars(priceCents - received)} left`
            : ""}
        </span>
      </div>
      {depositNeededCents !== null && (
        <p className={`small ${deposits >= depositNeededCents ? "status-ok" : "status-wait"}`}>
          {deposits >= depositNeededCents
            ? `Deposit received (${formatDollars(deposits)}). The job can move to Ready to schedule.`
            : `Deposit needed to schedule: ${formatDollars(depositNeededCents)}. Received so far: ${formatDollars(deposits)}.`}
        </p>
      )}
      {problems.length > 0 && (
        <div className="notice notice-error" role="alert">
          <ul className="tight">
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
      )}
      {payments.length > 0 && (
        <table className="lines">
          <thead>
            <tr>
              <th>Date</th>
              <th>For</th>
              <th>How</th>
              <th>Reference</th>
              <th className="num">Amount</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {payments.map((p) => (
              <tr key={p.id} className={p.voided ? "voided" : undefined}>
                <td>{p.receivedOn}</td>
                <td>{PAYMENT_KINDS[p.kind]}</td>
                <td>{PAYMENT_METHODS[p.method]}</td>
                <td>{p.reference}</td>
                <td className="num mono">{formatDollars(p.amountCents)}</td>
                <td className="num">
                  {p.voided ? (
                    <span className="muted small">Voided</span>
                  ) : (
                    canRecord && (
                      <form method="post" action={`/api/jobs/${jobId}/payments`}>
                        <input type="hidden" name="action" value="void" />
                        <input type="hidden" name="payment" value={p.id} />
                        <button className="link-btn" type="submit">
                          Void
                        </button>
                      </form>
                    )
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {canRecord && (
        <details className="redo" open={openForm || (payments.length === 0 && depositNeededCents !== null)}>
          <summary>Record a payment</summary>
          <form className="pay-form" method="post" action={`/api/jobs/${jobId}/payments`}>
            <label>
              Amount
              <span className="unit-input">
                <input name="amount" inputMode="decimal" required maxLength={14} placeholder="0.00" />
                <span className="unit">$</span>
              </span>
            </label>
            <label>
              For
              <select name="kind" defaultValue={deposits > 0 ? "progress" : "deposit"}>
                {Object.entries(PAYMENT_KINDS)
                  .filter(([k]) => k !== "refund" || canRefund)
                  .map(([k, v]) => (
                    <option key={k} value={k}>
                      {k === "refund" ? "Refund (money back to the homeowner)" : v}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              How
              <select name="method" defaultValue="check">
                {Object.entries(PAYMENT_METHODS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Received
              <input name="received" type="date" max={today} defaultValue={today} required />
            </label>
            <label>
              Check # or note <span className="hint">optional; for a refund, why</span>
              <input name="reference" maxLength={80} />
            </label>
            {overpayment === "confirm" && (
              <label className="check-line">
                <input type="checkbox" name="overpay" value="1" /> They paid more than owed
              </label>
            )}
            <div className="form-actions">
              <button className="btn btn-primary btn-sm" type="submit">
                Record payment
              </button>
            </div>
          </form>
          <p className="muted small">Taking card and bank payments in the app comes with payment processing, later.</p>
        </details>
      )}
    </section>
  );
}

const STEP_NAMES: Record<string, string> = {
  tear_off: "Tear-off done",
  dry_in: "Dried in",
  shingles: "Shingles installed",
  flashing: "Flashing and vents done",
  cleanup: "Cleanup done",
  final_walk: "Final walk",
};
const NOTE_NAMES: Record<string, string> = {
  note: "Note",
  decking: "Rotten decking",
  extra_sheets: "Extra sheets needed",
  other: "Other problem",
};

export type FieldActivity = {
  steps: { step: string; doneAt: string; doneBy: string | null }[];
  notes: {
    id: string;
    kind: string;
    sheets: number | null;
    body: string;
    createdAt: string;
    createdBy: string | null;
    seen: boolean;
  }[];
  photos: { id: string; step: string | null; caption: string; createdAt: string; takenBy: string | null }[];
};

/** What the crew sent from the roof: steps checked, notes and issues, and photos. */
export function FieldPanel({
  jobId,
  field,
  timeZone,
  canClear,
}: {
  jobId: string;
  field: FieldActivity;
  timeZone: string;
  canClear: boolean;
}) {
  const done = new Map(field.steps.map((s) => [s.step, s]));
  const unseen = field.notes.filter((n) => !n.seen).length;
  return (
    <section className="panel span-all" id="field">
      <div className="panel-head">
        <h2 className="section-title">From the crew</h2>
        <span className="muted small">
          {field.steps.length} of {Object.keys(STEP_NAMES).length} steps
          {unseen > 0 ? ` · ${unseen} new` : ""}
        </span>
      </div>
      <ol className="field-steps">
        {Object.entries(STEP_NAMES).map(([key, label]) => {
          const mark = done.get(key);
          return (
            <li key={key} className={mark ? "is-done" : ""}>
              <span>{label}</span>
              <span className="muted small">
                {mark ? `${mark.doneBy ?? ""} · ${when(new Date(mark.doneAt), timeZone)}` : "Not yet"}
              </span>
            </li>
          );
        })}
      </ol>
      {field.notes.length > 0 && (
        <>
          <ul className="field-notes">
            {field.notes.map((n) => (
              <li key={n.id} className={n.seen ? "" : "is-new"}>
                <strong>
                  {NOTE_NAMES[n.kind] ?? n.kind}
                  {n.kind === "extra_sheets" && n.sheets !== null ? `: ${n.sheets}` : ""}
                </strong>
                {n.body && <p>{n.body}</p>}
                <span className="muted small">
                  {n.createdBy ?? ""} · {when(new Date(n.createdAt), timeZone)}
                </span>
              </li>
            ))}
          </ul>
          {unseen > 0 && canClear && (
            <form method="post" action={`/api/jobs/${jobId}/field`}>
              <button className="btn btn-sm btn-quiet" type="submit">
                Mark {unseen === 1 ? "it" : `all ${unseen}`} seen
              </button>
            </form>
          )}
        </>
      )}
    </section>
  );
}

/** The final invoice: its number, the live balance, and the homeowner's link to copy. */
export function InvoicePanel({
  invoice,
  link,
  paidCents,
}: {
  invoice: { number: number; amountCents: number; issuedOn: string };
  link: string;
  paidCents: number;
}) {
  const due = Math.max(0, invoice.amountCents - paidCents);
  return (
    <section className="panel span-all" id="invoice">
      <div className="panel-head">
        <h2 className="section-title">Invoice {invoice.number}</h2>
        <span className="muted small">Issued {invoice.issuedOn}</span>
      </div>
      <p className={`small ${due === 0 ? "status-ok" : "status-wait"}`}>
        {due === 0
          ? `Paid in full (${formatDollars(invoice.amountCents)}). The job can be closed.`
          : `${formatDollars(due)} still due of ${formatDollars(invoice.amountCents)}. Record the final payment below when it comes in.`}
      </p>
      <label className="copy-link">
        Homeowner&apos;s invoice link: it always shows the current balance
        <input readOnly value={link} />
      </label>
      <p className="small">
        <a href={link} target="_blank" rel="noreferrer">
          Open the invoice
        </a>
      </p>
    </section>
  );
}

/** The company's own status for this stage. */
export function StatusPanel({
  jobId,
  view,
  canEdit,
  problem,
  timeZone,
}: {
  jobId: string;
  view: {
    status: { id: string; label: string; checklist: string[] } | null;
    choices: { id: string; label: string }[];
    done: { item: string; doneAt: string; doneBy: string | null }[];
  };
  canEdit: boolean;
  problem: string | null;
  timeZone: string;
}) {
  const done = new Map(view.done.map((d) => [d.item, d]));
  // Checklists now live in the company's Inspection and Install checklists, not under statuses.
  const list: string[] = [];
  const ticked = list.filter((i) => done.has(i)).length;
  return (
    <section className="panel span-all" id="status">
      <div className="panel-head">
        <h2 className="section-title">Status{view.status ? `: ${view.status.label}` : ""}</h2>
        {list.length > 0 && (
          <span className="muted small">
            {ticked} of {list.length} done
          </span>
        )}
      </div>
      {problem && (
        <p className="notice notice-error" role="alert">
          {problem}
        </p>
      )}
      {canEdit && (
        <form className="status-pick" method="post" action={`/api/jobs/${jobId}/status`}>
          <input type="hidden" name="action" value="set" />
          <label>
            Status
            <select name="status" defaultValue={view.status?.id ?? ""}>
              <option value="">No status</option>
              {view.choices.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
          <button className="btn btn-sm btn-quiet" type="submit">
            Set
          </button>
        </form>
      )}
      {list.length > 0 && (
        <ul className="checklist">
          {list.map((item) => {
            const mark = done.get(item);
            return (
              <li key={item} className={mark ? "is-done" : ""}>
                <form method="post" action={`/api/jobs/${jobId}/status`}>
                  <input type="hidden" name="action" value="tick" />
                  <input type="hidden" name="item" value={item} />
                  <input type="hidden" name="done" value={mark ? "0" : "1"} />
                  <button type="submit" disabled={!canEdit} aria-pressed={Boolean(mark)}>
                    <span className="box" aria-hidden="true">
                      {mark ? "✓" : ""}
                    </span>
                    <span>{item}</span>
                    {mark && (
                      <span className="muted small" style={{ marginLeft: "auto" }}>
                        {mark.doneBy ?? ""} · {when(new Date(mark.doneAt), timeZone)}
                      </span>
                    )}
                  </button>
                </form>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

const PHOTO_TAG_NAMES: Record<string, string> = {
  front: "Front of house",
  before: "Before",
  damage: "Damage",
  progress: "Progress",
  after: "After",
  other: "Other",
};

/** FieldCam on the job: take photos, tag them, pick the front-of-house picture. */
export function PhotosPanel({
  jobId,
  photos,
  canAdd,
  canDelete,
  timeZone,
  upload,
  report,
}: {
  jobId: string;
  photos: {
    id: string;
    tag: string;
    step: string | null;
    caption: string;
    isCover: boolean;
    createdAt: string;
    takenBy: string | null;
    markedAt?: string | null;
  }[];
  canAdd: boolean;
  canDelete: boolean;
  timeZone: string;
  upload: React.ReactNode;
  report?: React.ReactNode;
}) {
  const hasCover = photos.some((p) => p.isCover || p.tag === "front");
  return (
    <section className="panel span-all" id="photos">
      <div className="panel-head">
        <h2 className="section-title">Photos</h2>
        <span className="muted small">
          {photos.length} {photos.length === 1 ? "photo" : "photos"}
          {hasCover ? " · front of house set" : ""}
        </span>
      </div>
      {!hasCover && photos.length > 0 && (
        <p className="small status-wait">
          No front-of-house photo yet. Pick one so it opens the homeowner presentation.
        </p>
      )}
      {canAdd && upload}
      {photos.length > 0 && report}
      {photos.length === 0 ? (
        <p className="muted small">No photos yet. Start with the front of the house.</p>
      ) : (
        <ul className="fc-grid">
          {photos.map((p) => (
            <li key={p.id} className={p.isCover ? "is-cover" : ""}>
              <a
                href={`/api/photos/${p.id}${p.markedAt ? `?v=${Date.parse(p.markedAt)}` : ""}`}
                target="_blank"
                rel="noreferrer"
              >
                <img
                  src={`/api/photos/${p.id}?size=thumb${p.markedAt ? `&v=${Date.parse(p.markedAt)}` : ""}`}
                  alt={p.caption || PHOTO_TAG_NAMES[p.tag] || "Job photo"}
                  loading="lazy"
                />
              </a>
              <div className="fc-meta">
                <span className="fc-tag">
                  {p.isCover ? "★ " : ""}
                  {PHOTO_TAG_NAMES[p.tag] ?? p.tag}
                  {p.step ? ` · ${STEP_NAMES[p.step] ?? ""}` : ""}
                </span>
                {p.caption && <span className="fc-caption">{p.caption}</span>}
                <span className="muted small">
                  {p.takenBy ?? ""} · {when(new Date(p.createdAt), timeZone)}
                  {p.markedAt ? " · marked up" : ""}
                </span>
              </div>
              {canAdd && <MarkupButton jobId={jobId} photoId={p.id} marked={Boolean(p.markedAt)} />}
              {canAdd && (
                <details className="fc-edit">
                  <summary>Edit</summary>
                  <form method="post" action={`/api/jobs/${jobId}/photos/edit`}>
                    <input type="hidden" name="photo" value={p.id} />
                    <input type="hidden" name="action" value="save" />
                    <select name="tag" defaultValue={p.tag} aria-label="Tag">
                      {Object.entries(PHOTO_TAG_NAMES).map(([k, v]) => (
                        <option key={k} value={k}>
                          {v}
                        </option>
                      ))}
                    </select>
                    <input
                      name="caption"
                      defaultValue={p.caption}
                      maxLength={200}
                      placeholder="Caption"
                      aria-label="Caption"
                    />
                    <button className="btn btn-sm btn-quiet" type="submit">
                      Save
                    </button>
                  </form>
                  <div className="fc-actions">
                    {!p.isCover && (
                      <form method="post" action={`/api/jobs/${jobId}/photos/edit`}>
                        <input type="hidden" name="photo" value={p.id} />
                        <input type="hidden" name="action" value="cover" />
                        <button className="link-btn" type="submit">
                          Use as front of house
                        </button>
                      </form>
                    )}
                    {canDelete && (
                      <form method="post" action={`/api/jobs/${jobId}/photos/edit`}>
                        <input type="hidden" name="photo" value={p.id} />
                        <input type="hidden" name="action" value="delete" />
                        <button className="link-btn danger-link" type="submit">
                          Delete
                        </button>
                      </form>
                    )}
                  </div>
                </details>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const centsText = (c: number | null) => (c === null ? "" : (c / 100).toFixed(2));

/** The insurance claim: carrier, claim number, adjuster, scope numbers, and the certificate of completion. */
export function ClaimPanel({
  jobId,
  claim,
  carriers: _carriers,
  certificate,
  certificateProblems,
  canEdit,
  problems,
  saved,
  money = null,
}: {
  jobId: string;
  claim: {
    carrierId: string | null;
    claimNumber: string;
    policyNumber: string;
    dateOfLoss: string | null;
    adjusterName: string;
    adjusterEmail: string;
    adjusterPhone: string;
    scopeTotalCents: number | null;
    deductibleCents: number | null;
    depreciationCents: number | null;
    supplementCents?: number | null;
  } | null;
  money?: ClaimMoney | null;
  carriers: { id: string; name: string; claimsEmail: string | null }[];
  certificate: {
    claimNumber: string;
    carrierEmail: string;
    homeownerSigned: { name: string } | null;
    repSigned: { name: string } | null;
    sentAt: string | null;
  } | null;
  certificateProblems: string[];
  canEdit: boolean;
  problems: string[];
  saved: string | null;
}) {
  return (
    <section className="panel span-all" id="claim">
      <div className="panel-head">
        <h2 className="section-title">Claim money and certificate</h2>
        {claim?.claimNumber && <span className="muted small">Claim {claim.claimNumber}</span>}
      </div>
      {saved && <p className="notice notice-ok">{saved}</p>}
      {money && (
        <div className="claim-money">
          <table className="lines">
            <tbody>
              <tr>
                <td>Approved claim (scope + supplements)</td>
                <td className="num mono">{formatDollars(money.approvedCents)}</td>
              </tr>
              <tr>
                <td>Held depreciation</td>
                <td className="num mono">−{formatDollars(money.depreciationCents)}</td>
              </tr>
              <tr>
                <td>Actual cash value</td>
                <td className="num mono">{formatDollars(money.acvCents)}</td>
              </tr>
              <tr>
                <td>First check from the carrier (ACV − deductible)</td>
                <td className="num mono">{formatDollars(money.firstCheckCents)}</td>
              </tr>
              <tr>
                <td>Homeowner pays (deductible{money.upgradesCents > 0 ? " + upgrades" : ""})</td>
                <td className="num mono">{formatDollars(money.homeownerShareCents)}</td>
              </tr>
            </tbody>
          </table>
          <ul className="tight small">
            <li className={money.firstCheckOutstandingCents === 0 ? "status-ok" : "status-wait"}>
              First check:{" "}
              {money.firstCheckOutstandingCents === 0
                ? "received"
                : `${formatDollars(money.firstCheckOutstandingCents)} to come`}
            </li>
            <li className={money.depreciationOutstandingCents === 0 ? "status-ok" : "status-wait"}>
              Depreciation:{" "}
              {money.depreciationOutstandingCents === 0
                ? "released"
                : `${formatDollars(money.depreciationOutstandingCents)} to be released after completion`}
            </li>
            <li className={money.homeownerOutstandingCents === 0 ? "status-ok" : "status-wait"}>
              Homeowner:{" "}
              {money.homeownerOutstandingCents === 0
                ? "paid"
                : `${formatDollars(money.homeownerOutstandingCents)} still owed`}
            </li>
          </ul>
          <p className="hint small">
            Record carrier checks as &ldquo;Insurance check&rdquo; under Payments so they count here.
          </p>
        </div>
      )}
      {problems.length > 0 && (
        <div className="notice notice-error" role="alert">
          <ul className="tight">
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
      )}
      <form className="form-grid claim-form" method="post" action={`/api/jobs/${jobId}/claim`}>
        <input type="hidden" name="action" value="save" />
        <label>
          Scope total (contract price on the scope)
          <span className="unit-input">
            <input
              name="scope"
              inputMode="decimal"
              maxLength={14}
              defaultValue={centsText(claim?.scopeTotalCents ?? null)}
              disabled={!canEdit}
            />
            <span className="unit">$</span>
          </span>
        </label>
        <label>
          Deductible
          <span className="unit-input">
            <input
              name="deductible"
              inputMode="decimal"
              maxLength={14}
              defaultValue={centsText(claim?.deductibleCents ?? null)}
              disabled={!canEdit}
            />
            <span className="unit">$</span>
          </span>
        </label>
        <label>
          Depreciation held back
          <span className="unit-input">
            <input
              name="depreciation"
              inputMode="decimal"
              maxLength={14}
              defaultValue={centsText(claim?.depreciationCents ?? null)}
              disabled={!canEdit}
            />
            <span className="unit">$</span>
          </span>
        </label>
        <label>
          Approved supplements
          <span className="unit-input">
            <input
              name="supplements"
              inputMode="decimal"
              maxLength={14}
              defaultValue={centsText(claim?.supplementCents ?? null)}
              disabled={!canEdit}
            />
            <span className="unit">$</span>
          </span>
        </label>
        {canEdit && (
          <div className="form-actions span-2">
            <button className="btn btn-sm btn-quiet" type="submit">
              Save claim
            </button>
          </div>
        )}
      </form>

      <div className="coc-panel">
        <h3 className="sub-title">Certificate of completion</h3>
        {certificate === null ? (
          certificateProblems.length > 0 ? (
            <>
              <p className="small muted">Before it can be made:</p>
              <ul className="tight small">
                {certificateProblems.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            </>
          ) : (
            canEdit && (
              <form method="post" action={`/api/jobs/${jobId}/claim`}>
                <input type="hidden" name="action" value="make" />
                <button className="btn btn-primary btn-sm" type="submit">
                  Make the certificate
                </button>
              </form>
            )
          )
        ) : (
          <>
            <ul className="coc-steps small">
              <li className={certificate.homeownerSigned ? "status-ok" : "status-wait"}>
                {certificate.homeownerSigned
                  ? `Homeowner signed (${certificate.homeownerSigned.name})`
                  : "Homeowner hasn't signed"}
              </li>
              <li className={certificate.repSigned ? "status-ok" : "status-wait"}>
                {certificate.repSigned ? `Company signed (${certificate.repSigned.name})` : "Company rep hasn't signed"}
              </li>
              <li className={certificate.sentAt ? "status-ok" : "status-wait"}>
                {certificate.sentAt
                  ? `Queued to ${certificate.carrierEmail} with "Claim ${certificate.claimNumber}" in the subject`
                  : "Not sent yet"}
              </li>
            </ul>
            <div className="coc-actions">
              <a className="btn btn-primary btn-sm" href={`/jobs/${jobId}/certificate`}>
                {certificate.homeownerSigned && certificate.repSigned ? "Open certificate" : "Open to sign"}
              </a>
              {!certificate.sentAt && canEdit && (
                <form method="post" action={`/api/jobs/${jobId}/claim`}>
                  <input type="hidden" name="action" value="make" />
                  <button className="link-btn" type="submit">
                    Remake with the latest claim details
                  </button>
                </form>
              )}
            </div>
          </>
        )}
      </div>
    </section>
  );
}

const COST_NAMES: Record<string, string> = {
  materials: "Materials",
  labor: "Labor",
  dump: "Dump",
  delivery: "Delivery",
  permit: "Permits",
  other: "Supervision and other",
};

/** Job costing: the plan from the sale next to what's really been spent, and the profit. */
export function CostingPanel({
  jobId,
  costing,
  canRecord,
  problems,
  today,
}: {
  jobId: string;
  costing: {
    priceCents: number | null;
    lines: { category: string; estimatedCents: number; actualCents: number; usingEstimate: boolean }[];
    commissionCents: number;
    overrideCents: number;
    estimatedCostCents: number;
    actualCostCents: number;
    estimatedProfitCents: number | null;
    actualProfitCents: number | null;
    entries: {
      id: string;
      category: string;
      vendor: string;
      note: string;
      amountCents: number;
      spentOn: string;
      voided: boolean;
    }[];
  };
  canRecord: boolean;
  problems: string[];
  today: string;
}) {
  const pct = (profit: number | null) =>
    profit === null || !costing.priceCents ? "" : ` (${((profit / costing.priceCents) * 100).toFixed(1)}%)`;
  return (
    <section className="panel span-all" id="costing">
      <div className="panel-head">
        <h2 className="section-title">Job costing</h2>
        {costing.actualProfitCents !== null && (
          <span className={`small ${costing.actualProfitCents >= 0 ? "status-ok" : "status-bad"}`}>
            Profit {formatDollars(costing.actualProfitCents)}
            {pct(costing.actualProfitCents)}
          </span>
        )}
      </div>
      {problems.length > 0 && (
        <div className="notice notice-error" role="alert">
          <ul className="tight">
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
      )}
      <table className="lines">
        <thead>
          <tr>
            <th>Cost</th>
            <th className="num">Planned</th>
            <th className="num">Actual</th>
            <th className="num">Difference</th>
          </tr>
        </thead>
        <tbody>
          {costing.lines.map((l) => (
            <tr key={l.category}>
              <td>{COST_NAMES[l.category] ?? l.category}</td>
              <td className="num mono">{formatDollars(l.estimatedCents)}</td>
              <td className="num mono">
                {formatDollars(l.actualCents)}
                {l.usingEstimate && l.estimatedCents > 0 && <span className="muted small"> planned</span>}
              </td>
              <td className={`num mono ${l.actualCents > l.estimatedCents ? "status-bad" : ""}`}>
                {l.usingEstimate ? "" : formatDollars(l.actualCents - l.estimatedCents)}
              </td>
            </tr>
          ))}
          <tr>
            <td>Commission and override</td>
            <td className="num mono">{formatDollars(costing.commissionCents + costing.overrideCents)}</td>
            <td className="num mono">{formatDollars(costing.commissionCents + costing.overrideCents)}</td>
            <td />
          </tr>
          <tr className="total">
            <td>Total cost</td>
            <td className="num mono">{formatDollars(costing.estimatedCostCents)}</td>
            <td className="num mono">{formatDollars(costing.actualCostCents)}</td>
            <td className="num mono">{formatDollars(costing.actualCostCents - costing.estimatedCostCents)}</td>
          </tr>
          {costing.priceCents !== null && (
            <tr className="total">
              <td>Profit on {formatDollars(costing.priceCents)}</td>
              <td className="num mono">
                {formatDollars(costing.estimatedProfitCents ?? 0)}
                {pct(costing.estimatedProfitCents)}
              </td>
              <td className="num mono">
                {formatDollars(costing.actualProfitCents ?? 0)}
                {pct(costing.actualProfitCents)}
              </td>
              <td />
            </tr>
          )}
        </tbody>
      </table>
      {costing.entries.length > 0 && (
        <table className="lines">
          <thead>
            <tr>
              <th>Date</th>
              <th>For</th>
              <th>Paid to</th>
              <th>Note</th>
              <th className="num">Amount</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {costing.entries.map((e) => (
              <tr key={e.id} className={e.voided ? "voided" : undefined}>
                <td>{e.spentOn}</td>
                <td>{COST_NAMES[e.category] ?? e.category}</td>
                <td>{e.vendor}</td>
                <td>{e.note}</td>
                <td className="num mono">{formatDollars(e.amountCents)}</td>
                <td className="num">
                  {e.voided ? (
                    <span className="muted small">Voided</span>
                  ) : (
                    canRecord && (
                      <form method="post" action={`/api/jobs/${jobId}/costs`}>
                        <input type="hidden" name="action" value="void" />
                        <input type="hidden" name="cost" value={e.id} />
                        <button className="link-btn" type="submit">
                          Void
                        </button>
                      </form>
                    )
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {canRecord && (
        <details className="redo">
          <summary>Record a cost</summary>
          <form className="pay-form" method="post" action={`/api/jobs/${jobId}/costs`}>
            <input type="hidden" name="action" value="add" />
            <label>
              Amount
              <span className="unit-input">
                <input name="amount" inputMode="decimal" required maxLength={14} placeholder="0.00" />
                <span className="unit">$</span>
              </span>
            </label>
            <label>
              For
              <select name="category" defaultValue="materials">
                {Object.entries(COST_NAMES).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Paid to
              <input name="vendor" maxLength={80} placeholder="ABC Supply" />
            </label>
            <label>
              Date
              <input name="date" type="date" defaultValue={today} max={today} required />
            </label>
            <label>
              Note
              <input name="note" maxLength={200} placeholder="Invoice 88213" />
            </label>
            <div className="form-actions">
              <button className="btn btn-primary btn-sm" type="submit">
                Record cost
              </button>
            </div>
          </form>
        </details>
      )}
    </section>
  );
}

export function ChangeOrdersPanel({
  jobId,
  changeOrders,
  basePriceCents,
  canAdd,
  canCredit,
  problems,
  today,
}: {
  jobId: string;
  changeOrders: ChangeOrder[];
  basePriceCents: number | null;
  canAdd: boolean;
  canCredit: boolean;
  problems: string[];
  today: string;
}) {
  const live = changeOrders.filter((c) => !c.voided);
  const total = live.reduce((s, c) => s + c.priceCents, 0);
  return (
    <section className="panel span-all" id="change-orders">
      <div className="panel-head">
        <h2 className="section-title">Change orders</h2>
        <span className="muted small">
          {basePriceCents !== null && live.length > 0
            ? `Sold at ${formatDollars(basePriceCents)} · changes ${total >= 0 ? "+" : "−"}${formatDollars(Math.abs(total))} · contract ${formatDollars(basePriceCents + total)}`
            : "Work added or taken off after the sale"}
        </span>
      </div>
      {problems.length > 0 && (
        <div className="notice notice-error" role="alert">
          <ul className="tight">
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
      )}
      {changeOrders.length > 0 && (
        <table className="lines">
          <thead>
            <tr>
              <th>#</th>
              <th>Change</th>
              <th>Approved</th>
              <th className="num">Price</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {changeOrders.map((c) => (
              <tr key={c.id} className={c.voided ? "voided" : undefined}>
                <td>{c.number}</td>
                <td>
                  {c.description}
                  {c.createdBy && <span className="muted small"> · {c.createdBy}</span>}
                </td>
                <td>{c.approvedOn}</td>
                <td className="num mono">
                  {c.priceCents >= 0 ? "+" : "−"}
                  {formatDollars(Math.abs(c.priceCents))}
                </td>
                <td className="num">
                  {c.voided ? (
                    <span className="muted small">Voided</span>
                  ) : (
                    canCredit && (
                      <form method="post" action={`/api/jobs/${jobId}/change-orders`}>
                        <input type="hidden" name="action" value="void" />
                        <input type="hidden" name="change_order" value={c.id} />
                        <button className="link-btn" type="submit">
                          Void
                        </button>
                      </form>
                    )
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {canAdd && (
        <details className="redo">
          <summary>Add a change order</summary>
          <form className="pay-form" method="post" action={`/api/jobs/${jobId}/change-orders`}>
            <label className="span-2">
              What changed
              <input
                name="description"
                required
                minLength={3}
                maxLength={300}
                placeholder="Replace 6 sheets of rotted decking"
              />
            </label>
            <label>
              Price change
              <span className="hint">{canCredit ? "add, or a minus for a credit" : "added to the contract"}</span>
              <span className="unit-input">
                <input name="price" inputMode="decimal" required maxLength={14} placeholder="850.00" />
                <span className="unit">$</span>
              </span>
            </label>
            <label>
              Cost to you
              <span className="hint">optional, for profit</span>
              <span className="unit-input">
                <input name="cost" inputMode="decimal" maxLength={14} placeholder="0.00" />
                <span className="unit">$</span>
              </span>
            </label>
            <label>
              Homeowner approved on
              <input type="date" name="approved" required max={today} defaultValue={today} />
            </label>
            <div className="form-actions">
              <button className="btn btn-primary btn-sm" type="submit">
                Add change order
              </button>
            </div>
          </form>
        </details>
      )}
    </section>
  );
}

export function AgreementPanel({
  jobId,
  agreement,
  canPrepare,
  canVoid,
  ready,
  required,
  problems,
  timeZone,
  email = null,
}: {
  jobId: string;
  agreement: Agreement | null;
  /** Before the sale, for people who sell. */
  canPrepare: boolean;
  canVoid: boolean;
  /** An option, colors and price are saved, so there's something to write up. */
  ready: boolean;
  /** The company requires a signed agreement before Sold. */
  required: boolean;
  problems: string[];
  timeZone: string;
  /** The Email agreement form. */
  email?: React.ReactNode;
}) {
  const stamp = (d: Date) =>
    new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZone,
    }).format(d);
  return (
    <section className="panel span-all" id="agreement">
      <h2 className="section-title">Agreement</h2>
      {problems.length > 0 && (
        <div className="notice notice-error" role="alert">
          <ul className="tight">
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
      )}
      {agreement === null ? (
        <>
          <p className="muted small">
            {ready
              ? "Write up the agreement with the option, colors and price you saved, and have the homeowner sign on this screen."
              : "Once the homeowner picks the option, colors and price, write up the agreement here for them to sign."}
            {required ? " Your company requires a signed agreement before the job is sold." : ""}
          </p>
          {canPrepare && ready && (
            <form method="post" action={`/api/jobs/${jobId}/agreement`}>
              <input type="hidden" name="action" value="prepare" />
              <button className="btn btn-primary btn-sm" type="submit">
                Write up the agreement
              </button>
            </form>
          )}
        </>
      ) : agreement.signedAt ? (
        <>
          <p>
            <strong>Signed</strong> by {agreement.signedName} · {stamp(agreement.signedAt)} ·{" "}
            {formatDollars(agreement.priceCents)}
          </p>
          <p>
            <a className="btn btn-quiet btn-sm" href={`/jobs/${jobId}/agreement`}>
              View or print
            </a>
          </p>
          {canVoid && (
            <details className="redo">
              <summary>Void it (to write up a new one)</summary>
              <form method="post" action={`/api/jobs/${jobId}/agreement`} className="stack">
                <input type="hidden" name="action" value="void" />
                <input type="hidden" name="agreement" value={agreement.id} />
                <label>
                  Why?
                  <input
                    name="reason"
                    required
                    minLength={5}
                    maxLength={300}
                    placeholder="e.g. Homeowner changed colors"
                  />
                </label>
                <button className="btn btn-danger btn-sm" type="submit">
                  Void the signed agreement
                </button>
              </form>
            </details>
          )}
        </>
      ) : (
        <>
          <p>
            Written up {stamp(agreement.createdAt)} for {formatDollars(agreement.priceCents)}.{" "}
            <strong>Waiting for the homeowner&apos;s signature.</strong>
          </p>
          <div className="out-actions">
            <a className="btn btn-primary btn-sm" href={`/jobs/${jobId}/agreement`}>
              Open for signing
            </a>
            {canPrepare && (
              <form method="post" action={`/api/jobs/${jobId}/agreement`}>
                <input type="hidden" name="action" value="prepare" />
                <button className="btn btn-quiet btn-sm" type="submit">
                  Write it up again
                </button>
              </form>
            )}
          </div>
        </>
      )}
      {email}
    </section>
  );
}

export function DocumentsPanel({
  jobId,
  docs,
  templates,
  canPrepare,
  canVoid,
  problems,
  timeZone,
}: {
  jobId: string;
  docs: JobDocument[];
  templates: DocumentTemplate[];
  canPrepare: boolean;
  canVoid: boolean;
  problems: string[];
  timeZone: string;
}) {
  const day = (d: Date) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone }).format(d);
  const status = (d: JobDocument) => {
    if (d.voidedAt) return "Voided";
    const home = d.homeownerSignedAt !== null;
    const co = !d.companySigns || d.companySignedAt !== null;
    if (home && co) return `Signed ${day(d.homeownerSignedAt as Date)}`;
    if (home) return "Waiting for the company's signature";
    return "Waiting for the homeowner";
  };
  return (
    <section className="panel span-all" id="documents">
      <h2 className="section-title">Documents</h2>
      {problems.length > 0 && (
        <div className="notice notice-error" role="alert">
          <ul className="tight">
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
      )}
      {docs.length === 0 ? (
        <p className="muted small">No documents on this job yet.</p>
      ) : (
        <ul className="doc-list">
          {docs.map((d) => (
            <li key={d.id} className={d.voidedAt ? "muted" : undefined}>
              <div className="doc-row">
                <a href={`/jobs/${jobId}/documents/${d.id}`}>
                  <strong>{d.title}</strong>
                </a>
                <span className="small muted">{status(d)}</span>
                {!d.voidedAt && (
                  <a className="small" href={`/api/jobs/${jobId}/documents/${d.id}/pdf`} target="_blank" rel="noopener">
                    PDF
                  </a>
                )}
              </div>
              {canVoid && !d.voidedAt && (
                <details className="redo">
                  <summary>Void</summary>
                  <form method="post" action={`/api/jobs/${jobId}/documents`} className="stack">
                    <input type="hidden" name="action" value="void" />
                    <input type="hidden" name="doc" value={d.id} />
                    <label>
                      Why?
                      <input name="reason" required minLength={5} maxLength={300} />
                    </label>
                    <button className="btn btn-danger btn-sm" type="submit">
                      Void this document
                    </button>
                  </form>
                </details>
              )}
            </li>
          ))}
        </ul>
      )}
      {canPrepare &&
        (templates.length > 0 ? (
          <form method="post" action={`/api/jobs/${jobId}/documents`} className="doc-add">
            <input type="hidden" name="action" value="prepare" />
            <label>
              Add a document to sign
              <select name="template" required defaultValue="">
                <option value="" disabled>
                  Pick one
                </option>
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}
                  </option>
                ))}
              </select>
            </label>
            <button className="btn btn-primary btn-sm" type="submit">
              Write it up
            </button>
          </form>
        ) : (
          <p className="small muted">
            Add your own contracts and forms under Company Settings, Contracts and documents.
          </p>
        ))}
    </section>
  );
}

/** A job's inspection or install checklist, in the company's own words. Tap to tick. */
export function ChecklistPanel({
  jobId,
  kind,
  title,
  lines,
  canTick,
  problem,
  timeZone,
}: {
  jobId: string;
  kind: "inspection" | "install";
  title: string;
  lines: { id: string; label: string; done: boolean; doneAt: Date | null; doneBy: string | null; retired: boolean }[];
  canTick: boolean;
  problem: string | null;
  timeZone: string;
}) {
  const current = lines.filter((l) => !l.retired);
  const done = current.filter((l) => l.done).length;
  const stamp = (d: Date) =>
    new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZone,
    }).format(d);
  return (
    <section
      className="panel span-all"
      id={`checklist-${kind}`}
      data-jump={kind === "inspection" ? "Inspection" : "Install list"}
    >
      <h2 className="section-title">
        {title}{" "}
        <span className={`muted small${done === current.length && current.length > 0 ? " ok-text" : ""}`}>
          {done} of {current.length}
        </span>
      </h2>
      {problem && <p className="notice notice-error">{problem}</p>}
      <ul className="job-checklist">
        {lines.map((l) => (
          <li key={l.id} className={l.done ? "done" : undefined}>
            {canTick && !l.retired ? (
              <form method="post" action={`/api/jobs/${jobId}/checklist`}>
                <input type="hidden" name="kind" value={kind} />
                <input type="hidden" name="item" value={l.id} />
                <input type="hidden" name="done" value={l.done ? "0" : "1"} />
                <button type="submit" className="job-check" aria-pressed={l.done}>
                  <span className="next-mark" aria-hidden="true">
                    {l.done ? "✓" : ""}
                  </span>
                  <span className="job-check-text">
                    {l.label}
                    {l.done && (
                      <small className="muted">
                        {l.doneBy ?? "Someone"} · {l.doneAt ? stamp(l.doneAt) : ""}
                      </small>
                    )}
                  </span>
                </button>
              </form>
            ) : (
              <div className="job-check">
                <span className="next-mark" aria-hidden="true">
                  {l.done ? "✓" : ""}
                </span>
                <span className="job-check-text">
                  {l.label}
                  {l.retired && <small className="muted">no longer on your list</small>}
                  {l.done && !l.retired && (
                    <small className="muted">
                      {l.doneBy ?? "Someone"} · {l.doneAt ? stamp(l.doneAt) : ""}
                    </small>
                  )}
                </span>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
