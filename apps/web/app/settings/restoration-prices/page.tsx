import { redirect } from "next/navigation";
import { can } from "@reroof/auth";
import { getEstimateSettings, getRestorationPriceBook } from "@reroof/db";
import { PLACEHOLDER_PRICE_BOOK, TRADE_LABELS, TRADES } from "@reroof/interior";
import { Shell } from "@/components/shell";
import { inDivision, requireUser, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<Record<string, string | undefined>> };

const dollars = (cents: number) => (cents / 100).toFixed(2);

/** Restoration: the company's own prices for the room-scan estimate, plus overhead, profit and tax. */
export default async function RestorationPricesPage({ searchParams }: Props) {
  const user = await requireUser();
  if (!can(user.role, "settings.manage")) redirect("/");
  if (user.division !== "restoration") redirect("/settings/pricing");
  const query = await searchParams;
  const [branding, data] = await Promise.all([
    tenantBranding(user.tenantId),
    inDivision(user, async (tx) => ({
      book: await getRestorationPriceBook(tx),
      settings: await getEstimateSettings(tx),
    })),
  ]);
  const { book, settings } = data;
  const problems = (() => {
    try {
      return query.p ? (JSON.parse(query.p) as string[]) : [];
    } catch {
      return [];
    }
  })();
  const total = Object.keys(PLACEHOLDER_PRICE_BOOK.items).length;
  const own = new Set(book.ownSkus);

  return (
    <Shell user={user} branding={branding} section="restorationprices" title="Restoration prices">
      {query.m === "saved" && <p className="notice notice-ok">Prices saved. Every estimate uses them now.</p>}
      {problems.length > 0 && (
        <div className="notice notice-error" role="alert">
          <ul className="tight">
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
      )}
      <p className="muted">
        {book.pricedCount === total
          ? "All items have your prices."
          : `${book.pricedCount} of ${total} items have your prices. The rest use $1.00 sample prices, and estimates say DRAFT until every item is priced.`}
      </p>
      <form method="post" action="/api/settings/restoration-prices" className="stack">
        <section className="panel">
          <h2 className="section-title">Overhead, profit and tax</h2>
          <div className="form-grid">
            <label>
              Overhead %
              <input name="overheadPct" inputMode="decimal" defaultValue={settings.overheadPct} required />
            </label>
            <label>
              Profit %
              <input name="profitPct" inputMode="decimal" defaultValue={settings.profitPct} required />
            </label>
            <label>
              Sales tax on materials %
              <input name="taxPct" inputMode="decimal" defaultValue={settings.taxPct} required />
            </label>
          </div>
          <p className="muted small">Insurance work usually carries 10% overhead and 10% profit.</p>
        </section>

        {TRADES.map((trade) => {
          const items = Object.values(book.items).filter((i) => i.trade === trade);
          return (
            <section key={trade} className="panel">
              <h2 className="section-title">{TRADE_LABELS[trade]}</h2>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Item</th>
                      <th>Per</th>
                      <th className="num">Material $</th>
                      <th className="num">Labor $</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((i) => (
                      <tr key={i.sku}>
                        <td>{i.description}</td>
                        <td className="muted">{i.unit}</td>
                        <td className="num">
                          <input
                            className="price-input"
                            name={`m_${i.sku}`}
                            inputMode="decimal"
                            defaultValue={own.has(i.sku) ? dollars(i.materialCents) : ""}
                            placeholder="not set"
                            aria-label={`${i.description} material per ${i.unit}`}
                          />
                        </td>
                        <td className="num">
                          <input
                            className="price-input"
                            name={`l_${i.sku}`}
                            inputMode="decimal"
                            defaultValue={own.has(i.sku) ? dollars(i.laborCents) : ""}
                            placeholder="not set"
                            aria-label={`${i.description} labor per ${i.unit}`}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          );
        })}
        <div className="form-actions">
          <button className="btn btn-primary" type="submit">
            Save prices
          </button>
        </div>
      </form>
    </Shell>
  );
}
