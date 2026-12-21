import { redirect } from "next/navigation";
import { can } from "@reroof/auth";
import { pricingSettings, quotingSupplier, shingleOptions } from "@reroof/db";
import { formatDollars } from "@reroof/workflow";
import { Shell } from "@/components/shell";
import { todayIn } from "@/lib/jobs";
import { db, requireUser, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<Record<string, string | undefined>> };

const pct = (n: number) => `${Math.round(n * 1000) / 10}%`;

export default async function PricingPage({ searchParams }: Props) {
  const user = await requireUser();
  if (!can(user.role, "settings.manage")) redirect("/");
  const query = await searchParams;

  const [branding, data] = await Promise.all([
    tenantBranding(user.tenantId),
    db().withTenant(user.tenantId, async (tx) => {
      const tz = await tx.one<{ time_zone: string }>("SELECT time_zone FROM tenant_settings");
      const today = todayIn(tz?.time_zone ?? "America/Chicago");
      const [supplier, options, settings, suppliers, lists] = await Promise.all([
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
      ]);
      return { supplier, options, settings, suppliers, lists, today };
    }),
  ]);
  const { supplier, options, settings, suppliers, lists, today } = data;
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

        <section className="panel span-all">
          <h2 className="section-title">How prices are figured</h2>
          <dl className="numbers">
            <div>
              <dt>Gross profit target</dt>
              <dd>{pct(settings.gpTarget)}</dd>
            </div>
            <div>
              <dt>Lowest allowed</dt>
              <dd>{pct(settings.gpFloor)}</dd>
            </div>
            <div>
              <dt>Commission</dt>
              <dd>{pct(settings.commissionRate)}</dd>
            </div>
            <div>
              <dt>Override</dt>
              <dd>{pct(settings.overrideRate)}</dd>
            </div>
            <div>
              <dt>Margin basis</dt>
              <dd>{settings.marginBasis === "stacked" ? "Stacked" : "Straight"}</dd>
            </div>
            <div>
              <dt>Material tax</dt>
              <dd>{pct(settings.materialTaxRate)}</dd>
            </div>
            <div>
              <dt>Deposit</dt>
              <dd>{pct(settings.depositRate)}</dd>
            </div>
            <div>
              <dt>Delivery</dt>
              <dd>{formatDollars(settings.deliveryCents)}</dd>
            </div>
            <div>
              <dt>Dump</dt>
              <dd>{formatDollars(settings.dumpCents)}</dd>
            </div>
            <div>
              <dt>Project management</dt>
              <dd>{formatDollars(settings.projectManagementCents)}</dd>
            </div>
            <div>
              <dt>Labor per square</dt>
              <dd>
                {settings.labor.perSquareByPitch
                  .map((b) => `${formatDollars(b.cents)}${b.maxRise === null ? "+" : ` to ${b.maxRise}/12`}`)
                  .join(", ")}
              </dd>
            </div>
            <div>
              <dt>Waste</dt>
              <dd>
                {settings.wasteByPitch
                  .map((b) => `${pct(b.rate)}${b.maxRise === null ? " steeper" : ` to ${b.maxRise}/12`}`)
                  .join(", ")}
              </dd>
            </div>
          </dl>
          <p className="muted small">These come from your original CRM. Editing them here is coming next.</p>
        </section>

        <section className="panel span-all" id="upload">
          <h2 className="section-title">Load a new price list</h2>
          <form className="form-grid" method="post" action="/api/settings/price-list" encType="multipart/form-data">
            <label className="span-2">
              CSV file from your supplier
              <input name="file" type="file" accept=".csv,text/csv" required />
              <span className="hint">Columns: item_number, description, unit_price, note, uom</span>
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
