import { redirect } from "next/navigation";
import { can } from "@reroof/auth";
import { listReps, pricingSettings, quotingSupplier, shingleOptions } from "@reroof/db";
import { Shell } from "@/components/shell";
import { todayIn } from "@/lib/jobs";
import { inDivision, requireUser, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<Record<string, string | undefined>> };

const num = (n: number) => String(Math.round(n * 100) / 100);
const dollars = (cents: number) => (cents / 100).toFixed(2).replace(/\.00$/, "");

export default async function PricingPage({ searchParams }: Props) {
  const user = await requireUser();
  if (!can(user.role, "settings.manage")) redirect("/");
  const query = await searchParams;

  const [branding, data] = await Promise.all([
    tenantBranding(user.tenantId),
    inDivision(user, async (tx) => {
      const tz = await tx.one<{ time_zone: string }>("SELECT time_zone FROM tenant_settings");
      const today = todayIn(tz?.time_zone ?? "America/Chicago");
      const [supplier, options, settings, suppliers, lists, reps] = await Promise.all([
        quotingSupplier(tx, today),
        shingleOptions(tx),
        pricingSettings(tx),
        tx.query<{ id: string; name: string }>("SELECT id, name FROM suppliers WHERE active ORDER BY name"),
        tx.query<{ name: string; supplier: string; from: string; to: string; items: number; is_sample: boolean }>(
          `SELECT p.name, s.name AS supplier, to_char(p.effective_from, 'Mon D, YYYY') AS from,
                  to_char(p.effective_to, 'Mon D, YYYY') AS to, p.is_sample,
                  (SELECT count(*)::int FROM price_list_items i WHERE i.price_list_id = p.id) AS items
             FROM price_lists p JOIN suppliers s ON s.id = p.supplier_id
            ORDER BY p.created_at DESC LIMIT 10`,
        ),
        listReps(tx),
      ]);
      return { supplier, options, settings, suppliers, lists, reps, today };
    }),
  ]);
  const { supplier, options, settings, suppliers, lists, reps, today } = data;
  const numberProblems = (() => {
    try {
      return query.np ? (JSON.parse(query.np) as string[]) : [];
    } catch {
      return [];
    }
  })();
  const nextYear = `${Number(today.slice(0, 4)) + 1}${today.slice(4)}`;
  const fieldItem = (o: (typeof options)[number]) => {
    const c = o.items.field;
    return "itemNumber" in c ? c.itemNumber : `cheapest "${c.cheapestMatching.join(" ")}"`;
  };

  return (
    <Shell user={user} branding={branding} section="pricing" title="Pricing">
      {query.m === "sample" && (
        <p className="notice notice-ok">Sample price list and the two shingle options are loaded. Quotes work now.</p>
      )}
      {query.m === "loaded" && (
        <p className="notice notice-ok">
          Loaded {query.n} priced items{query.u && query.u !== "0" ? ` (${query.u} without a price were left out)` : ""}
          .
        </p>
      )}
      {query.m === "rep_added" && (
        <p className="notice notice-ok">Rep added. Waiting purchase orders now go to them.</p>
      )}
      {query.m === "numbers" && <p className="notice notice-ok">Pricing saved. New quotes use it.</p>}
      {query.m === "rep_removed" && <p className="notice notice-ok">Rep removed.</p>}
      {query.err && (
        <p className="notice notice-error" role="alert">
          {query.err}
        </p>
      )}

      {options.length === 0 && (
        <section className="panel callout">
          <div>
            <h2 className="section-title">Start with your old CRM&apos;s price list</h2>
            <p className="muted">
              Loads the 559-item supplier list from your original CRM, marked as a sample, plus two options: Malarkey
              Highlander NEX and Malarkey Vista. You can load your current list on top of it any time.
            </p>
          </div>
          <form method="post" action="/api/settings/sample-catalog">
            <button className="btn btn-primary btn-sm" type="submit">
              Load the sample
            </button>
          </form>
        </section>
      )}

      <div className="job-grid">
        <section className="panel">
          <h2 className="section-title">Price list used for quotes</h2>
          {supplier ? (
            <dl className="facts">
              <dt>Supplier</dt>
              <dd>{supplier.supplierName}</dd>
              <dt>List</dt>
              <dd>{supplier.priceList.name}</dd>
              <dt>Items</dt>
              <dd>{supplier.priceList.items.length}</dd>
              <dt>Good through</dt>
              <dd>{supplier.priceList.effectiveTo}</dd>
            </dl>
          ) : (
            <p className="muted">No price list is in force today. Quotes can&apos;t be built until one is loaded.</p>
          )}
        </section>

        <section className="panel">
          <h2 className="section-title">Shingle options shown to homeowners</h2>
          {options.length === 0 ? (
            <p className="muted">None yet.</p>
          ) : (
            <ul className="option-list">
              {options.map((o) => (
                <li key={o.key}>
                  <strong>{o.label}</strong>
                  <span className="muted small">
                    {o.warranty} · field shingle <span className="mono">{fieldItem(o)}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="panel span-all" id="numbers">
          <h2 className="section-title">How prices are figured</h2>
          {numberProblems.length > 0 && (
            <div className="notice notice-error" role="alert">
              <ul className="tight">
                {numberProblems.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            </div>
          )}
          <form method="post" action="/api/settings/pricing-numbers" className="numbers-form">
            <fieldset>
              <legend>Margin</legend>
              <label>
                Gross profit target
                <span className="unit-input">
                  <input name="gp" inputMode="decimal" defaultValue={num(settings.gpTarget * 100)} />
                  <span className="unit">%</span>
                </span>
              </label>
              <label>
                Lowest allowed
                <span className="unit-input">
                  <input name="floor" inputMode="decimal" defaultValue={num(settings.gpFloor * 100)} />
                  <span className="unit">%</span>
                </span>
              </label>
              <label>
                Sales commission
                <span className="unit-input">
                  <input name="commission" inputMode="decimal" defaultValue={num(settings.commissionRate * 100)} />
                  <span className="unit">%</span>
                </span>
              </label>
              <label>
                Override
                <span className="unit-input">
                  <input name="override" inputMode="decimal" defaultValue={num(settings.overrideRate * 100)} />
                  <span className="unit">%</span>
                </span>
              </label>
              <div className="span-all basis">
                <label className="check">
                  <input
                    type="radio"
                    name="basis"
                    value="stacked"
                    defaultChecked={settings.marginBasis === "stacked"}
                  />
                  <span>
                    <strong>Stacked</strong>: gross profit is what&apos;s left after commission and override are paid
                  </span>
                </label>
                <label className="check">
                  <input
                    type="radio"
                    name="basis"
                    value="straight"
                    defaultChecked={settings.marginBasis === "straight"}
                  />
                  <span>
                    <strong>Straight</strong>: commission and override come out of the gross profit
                  </span>
                </label>
              </div>
            </fieldset>
            <fieldset>
              <legend>Job costs</legend>
              <label>
                Material tax
                <span className="unit-input">
                  <input name="tax" inputMode="decimal" defaultValue={num(settings.materialTaxRate * 100)} />
                  <span className="unit">%</span>
                </span>
              </label>
              <label>
                Delivery
                <span className="unit-input">
                  <input name="delivery" inputMode="decimal" defaultValue={dollars(settings.deliveryCents)} />
                  <span className="unit">$</span>
                </span>
              </label>
              <label>
                Dump
                <span className="unit-input">
                  <input name="dump" inputMode="decimal" defaultValue={dollars(settings.dumpCents)} />
                  <span className="unit">$</span>
                </span>
              </label>
              <label>
                Project management
                <span className="unit-input">
                  <input name="pm" inputMode="decimal" defaultValue={dollars(settings.projectManagementCents)} />
                  <span className="unit">$</span>
                </span>
              </label>
              <label>
                Deposit (cash jobs)
                <span className="unit-input">
                  <input name="deposit" inputMode="decimal" defaultValue={num(settings.depositRate * 100)} />
                  <span className="unit">%</span>
                </span>
              </label>
            </fieldset>
            <fieldset>
              <legend>Labor per square (tear-off and install)</legend>
              {settings.labor.perSquareByPitch.map((b, i, all) => (
                <div key={i} className="band">
                  <span className="band-label">
                    {i === all.length - 1 ? (
                      "Steeper"
                    ) : (
                      <>
                        Up to{" "}
                        <input
                          name={`labor_rise_${i}`}
                          inputMode="numeric"
                          defaultValue={b.maxRise ?? ""}
                          aria-label="Pitch"
                        />
                        /12
                      </>
                    )}
                  </span>
                  <span className="unit-input">
                    <input
                      name={`labor_amt_${i}`}
                      inputMode="decimal"
                      defaultValue={dollars(b.cents)}
                      aria-label="Per square"
                    />
                    <span className="unit">$/sq</span>
                  </span>
                </div>
              ))}
            </fieldset>
            <fieldset>
              <legend>Waste</legend>
              {settings.wasteByPitch.map((b, i, all) => (
                <div key={i} className="band">
                  <span className="band-label">
                    {i === all.length - 1 ? (
                      "Steeper"
                    ) : (
                      <>
                        Up to{" "}
                        <input
                          name={`waste_rise_${i}`}
                          inputMode="numeric"
                          defaultValue={b.maxRise ?? ""}
                          aria-label="Pitch"
                        />
                        /12
                      </>
                    )}
                  </span>
                  <span className="unit-input">
                    <input
                      name={`waste_rate_${i}`}
                      inputMode="decimal"
                      defaultValue={num(b.rate * 100)}
                      aria-label="Waste"
                    />
                    <span className="unit">%</span>
                  </span>
                </div>
              ))}
            </fieldset>
            <fieldset>
              <legend>Materials</legend>
              <label className="check span-all">
                <input type="checkbox" name="ice_eaves" value="1" defaultChecked={settings.rules.iceWaterAtEaves} />
                Ice and water shield along the eaves
              </label>
              <label>
                Eave width
                <span className="unit-input">
                  <input name="ice_eave_width" inputMode="numeric" defaultValue={settings.rules.iceWaterEaveWidthFt} />
                  <span className="unit">ft</span>
                </span>
              </label>
              <label>
                Valley width
                <span className="unit-input">
                  <input
                    name="ice_valley_width"
                    inputMode="numeric"
                    defaultValue={settings.rules.iceWaterValleyWidthFt}
                  />
                  <span className="unit">ft</span>
                </span>
              </label>
              <label>
                Around each pipe
                <span className="unit-input">
                  <input
                    name="ice_per_pipe"
                    inputMode="numeric"
                    defaultValue={settings.rules.iceWaterSqftPerPenetration}
                  />
                  <span className="unit">sq ft</span>
                </span>
              </label>
              <label>
                Pipe boots if not measured
                <input name="pipe_boots" inputMode="numeric" defaultValue={settings.rules.pipeBoots} />
              </label>
            </fieldset>
            <fieldset>
              <legend>Extra labor</legend>
              {(
                [
                  ["drip", "Drip edge", settings.labor.dripEdgePerFtCents, "$/ft"],
                  ["ridgevent", "Ridge vent", settings.labor.ridgeVentPerFtCents, "$/ft"],
                  ["counter", "Counter flashing", settings.labor.counterFlashingPerFtCents, "$/ft"],
                  ["decking", "Decking", settings.labor.deckingPerSheetCents, "$/sheet"],
                  ["deadvalley", "Dead valley", settings.labor.deadValleyEachCents, "$ each"],
                  ["layer", "Extra layer", settings.labor.extraLayerPerSquareCents, "$/sq"],
                ] as const
              ).map(([name, label, value, unit]) => (
                <label key={name}>
                  {label}
                  <span className="unit-input">
                    <input name={name} inputMode="decimal" defaultValue={dollars(value)} />
                    <span className="unit">{unit}</span>
                  </span>
                </label>
              ))}
            </fieldset>
            <p className="muted small">
              New quotes use these numbers. Quotes already built keep the numbers they were built with.
            </p>
            <div className="form-actions">
              <button className="btn btn-primary btn-sm" type="submit">
                Save pricing
              </button>
            </div>
          </form>
        </section>

        <section className="panel span-all" id="reps">
          <h2 className="section-title">Supplier reps</h2>
          <p className="muted small">
            The person at your supplier who gets new orders. Purchase orders go to their email; a heads-up text goes to
            their mobile once texting is connected.
          </p>
          {reps.length > 0 && (
            <ul className="blocked-list">
              {reps.map((r) => (
                <li key={r.id}>
                  <span>
                    <strong>{r.name}</strong>
                    <span className="muted small">
                      {" "}
                      · {r.supplierName}
                      {r.branch ? `, ${r.branch}` : ""}
                      {r.email ? ` · ${r.email}` : ""}
                      {r.phone ? ` · ${r.phone.replace(/^\+1(\d{3})(\d{3})(\d{4})$/, "($1) $2-$3")}` : ""}
                    </span>
                  </span>
                  <form method="post" action="/api/settings/reps">
                    <input type="hidden" name="action" value="remove" />
                    <input type="hidden" name="id" value={r.id} />
                    <button className="link-btn" type="submit">
                      Remove
                    </button>
                  </form>
                </li>
              ))}
            </ul>
          )}
          {suppliers.length === 0 ? (
            <p className="muted small">Load a price list first; reps belong to a supplier.</p>
          ) : (
            <form className="form-grid" method="post" action="/api/settings/reps">
              <label>
                Supplier
                <select name="supplier" defaultValue={suppliers[0]?.id ?? ""}>
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Rep&apos;s name
                <input name="name" required maxLength={80} />
              </label>
              <label>
                Email <span className="hint">for purchase orders</span>
                <input name="email" type="email" maxLength={320} />
              </label>
              <label>
                Mobile <span className="hint">for texts</span>
                <input name="phone" type="tel" inputMode="tel" maxLength={30} />
              </label>
              <label className="span-2">
                Branch <span className="hint">optional</span>
                <input name="branch" maxLength={80} />
              </label>
              <div className="span-2 form-actions">
                <button className="btn btn-primary btn-sm" type="submit">
                  Add rep
                </button>
              </div>
            </form>
          )}
        </section>

        <section className="panel span-all" id="upload">
          <h2 className="section-title">Load a new price list</h2>
          <form className="form-grid" method="post" action="/api/settings/price-list" encType="multipart/form-data">
            <label className="span-2">
              CSV file from your supplier
              <input name="file" type="file" accept=".csv,text/csv" required />
              <span className="hint">
                Columns: item_number, description, unit_price, note, uom.{" "}
                <a href="/api/settings/price-template">Download a blank template</a> ·{" "}
                <a href="/api/settings/price-template?kind=example">Download the ABC Malarkey example</a>
              </span>
            </label>
            <label>
              Supplier
              <select name="supplier" defaultValue={suppliers[0]?.id ?? ""}>
                <option value="">New supplier…</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              New supplier name <span className="hint">only if new</span>
              <input name="new_supplier" maxLength={80} />
            </label>
            <label>
              Prices start
              <input name="from" type="date" required defaultValue={today} />
            </label>
            <label>
              Prices end
              <input name="to" type="date" required defaultValue={nextYear} />
            </label>
            <div className="span-2 form-actions">
              <button className="btn btn-primary btn-sm" type="submit">
                Load price list
              </button>
            </div>
          </form>
          {lists.length > 0 && (
            <table className="lines">
              <thead>
                <tr>
                  <th>List</th>
                  <th>Supplier</th>
                  <th>Dates</th>
                  <th className="num">Items</th>
                </tr>
              </thead>
              <tbody>
                {lists.map((l, i) => (
                  <tr key={i}>
                    <td>
                      {l.name}
                      {l.is_sample ? <span className="muted small"> · sample</span> : null}
                    </td>
                    <td>{l.supplier}</td>
                    <td>
                      {l.from} to {l.to}
                    </td>
                    <td className="num mono">{l.items}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>
    </Shell>
  );
}
