import { redirect } from "next/navigation";
import { can } from "@reroof/auth";
import { getCommissionPlan, listTeam, pricingSettings } from "@reroof/db";
import { Shell } from "@/components/shell";
import { inDivision, requireUser, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";
type Props = { searchParams: Promise<Record<string, string | undefined>> };

const show = (r: number | null) => (r === null ? "" : String(Math.round(r * 10000) / 100));

/** How the company pays its salespeople. */
export default async function CommissionsPage({ searchParams }: Props) {
  const user = await requireUser();
  if (!can(user.role, "settings.manage")) redirect("/more");
  const query = await searchParams;
  const { plan, pricingRate, reps } = await inDivision(user, async (tx) => ({
    plan: await getCommissionPlan(tx),
    pricingRate: (await pricingSettings(tx)).commissionRate,
    reps: (await listTeam(tx)).filter((m) => m.role === "sales" || m.role === "manager" || m.role === "owner"),
  }));
  const branding = await tenantBranding(user.tenantId);
  const rateOf = (id: string) => plan.repRates.find((r) => r.userId === id)?.rate ?? null;
  return (
    <Shell user={user} branding={branding} section="company" title="Commission plans">
      <p className="muted">
        Quotes are priced with the {show(pricingRate)}% commission under <a href="/settings/pricing">Pricing</a>. This
        page decides what each salesperson is actually owed. It&apos;s set on each job when it sells, so changing it
        later never changes a sold job.
      </p>
      {query.m === "saved" && (
        <p className="notice notice-ok">Commission plan saved. It applies to jobs sold from now on.</p>
      )}
      <form className="stack" method="post" action="/api/settings/commissions">
        <section className="panel">
          <h2 className="section-title">Paid on</h2>
          <div className="role-boxes">
            <label className="check-line">
              <input type="radio" name="basis" value="contract" defaultChecked={plan.basis === "contract"} /> A percent
              of the contract price
            </label>
            <label className="check-line">
              <input type="radio" name="basis" value="profit" defaultChecked={plan.basis === "profit"} /> A percent of
              the gross profit (price minus materials, labor, delivery, dump, supervision and override)
            </label>
          </div>
        </section>
        <section className="panel">
          <h2 className="section-title">Rates by who found the lead</h2>
          <p className="small muted">Leave blank to use the Pricing commission ({show(pricingRate)}%).</p>
          <div className="form-grid">
            <label>
              Company lead (website, ads, office)
              <span className="unit-input">
                <input
                  name="company_rate"
                  inputMode="decimal"
                  defaultValue={show(plan.companyLeadRate)}
                  placeholder={show(pricingRate)}
                />
                <span className="unit">%</span>
              </span>
            </label>
            <label>
              Self-generated (door knock, own referral)
              <span className="unit-input">
                <input
                  name="self_rate"
                  inputMode="decimal"
                  defaultValue={show(plan.selfLeadRate)}
                  placeholder={show(pricingRate)}
                />
                <span className="unit">%</span>
              </span>
            </label>
          </div>
        </section>
        <section className="panel">
          <h2 className="section-title">Special rate for a person</h2>
          <p className="small muted">A rate here wins over the lead rates. Leave blank for none.</p>
          <div className="form-grid">
            {reps.map((r) => (
              <label key={r.userId}>
                {r.name}
                <input type="hidden" name="rep" value={r.userId} />
                <span className="unit-input">
                  <input name="rep_rate" inputMode="decimal" defaultValue={show(rateOf(r.userId))} />
                  <span className="unit">%</span>
                </span>
              </label>
            ))}
          </div>
        </section>
        <section className="panel">
          <h2 className="section-title">When it can be paid</h2>
          <div className="role-boxes">
            <label className="check-line">
              <input type="radio" name="pay_on" value="sold" defaultChecked={plan.payOn === "sold"} /> At the sale
            </label>
            <label className="check-line">
              <input type="radio" name="pay_on" value="deposit" defaultChecked={plan.payOn === "deposit"} /> Once a
              deposit is in
            </label>
            <label className="check-line">
              <input type="radio" name="pay_on" value="collected" defaultChecked={plan.payOn === "collected"} /> Once
              the job is paid in full
            </label>
          </div>
        </section>
        <div className="form-actions">
          <button className="btn btn-primary" type="submit">
            Save plan
          </button>
        </div>
      </form>
    </Shell>
  );
}
