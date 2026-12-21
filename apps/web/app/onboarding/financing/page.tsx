import { redirect } from "next/navigation";
import { can } from "@reroof/auth";
import { getPresentationContent, pricingSettings } from "@reroof/db";
import { readErrors, SetupFrame } from "@/components/onboarding";
import { inDivision, requireUser, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";
type Props = { searchParams: Promise<Record<string, string | undefined>> };

const LENDERS = ["GreenSky", "Upgrade", "Service Finance", "Hearth", "EnerBank (Regions)", "Mosaic"];
const TERMS = [12, 24, 36, 60, 84, 120, 144, 180];

export default async function FinancingStep({ searchParams }: Props) {
  const user = await requireUser();
  if (!can(user.role, "settings.manage")) redirect("/");
  const query = await searchParams;
  const [branding, data] = await Promise.all([
    tenantBranding(user.tenantId),
    inDivision(user, async (tx) => ({ content: await getPresentationContent(tx), pricing: await pricingSettings(tx) })),
  ]);
  const { content, pricing } = data;
  const known = LENDERS.includes(content.financeLender);
  const pct = (n: number) => String(Math.round(n * 10000) / 100);

  return (
    <SetupFrame
      user={user}
      branding={branding}
      step="financing"
      title="Financing"
      intro="If you offer monthly payments, the presentation shows an estimate for each option. It's always labeled as an estimate, never a loan offer."
      notice={query.m === "saved" ? "Saved." : null}
      errors={readErrors(query.e)}
    >
      <form className="panel stack fin-form" method="post" action="/api/onboarding/financing">
        <fieldset className="seg-field">
          <legend>Do you offer financing?</legend>
          <label className="seg-option">
            <input type="radio" name="offered" value="yes" defaultChecked={content.financeOffered} /> Yes
          </label>
          <label className="seg-option">
            <input type="radio" name="offered" value="no" defaultChecked={!content.financeOffered} /> No
          </label>
        </fieldset>
        <div className="fin-details">
          <div className="pair-even">
            <label>
              Lender
              <select name="lender" defaultValue={known ? content.financeLender : "other"}>
                {LENDERS.map((l) => (
                  <option key={l} value={l}>
                    {l}
                  </option>
                ))}
                <option value="other">Another lender…</option>
              </select>
            </label>
            <label>
              Another lender&apos;s name <span className="hint">only if not listed</span>
              <input name="otherLender" maxLength={80} defaultValue={known ? "" : content.financeLender} />
            </label>
          </div>
          <fieldset className="seg-field">
            <legend>Terms to show (months)</legend>
            {TERMS.map((t) => (
              <label key={t} className="seg-option day-option">
                <input type="checkbox" name="term" value={t} defaultChecked={content.financeTermsMonths.includes(t)} />
                {t}
              </label>
            ))}
          </fieldset>
          <div className="pair-even">
            <label>
              Example rate (APR %) <span className="hint">for the estimate only</span>
              <input name="apr" inputMode="decimal" maxLength={6} defaultValue={pct(content.financeExampleApr)} />
            </label>
            <label>
              Down payment when financing (%)
              <input name="down" inputMode="decimal" maxLength={5} defaultValue={pct(pricing.financeDownRate)} />
            </label>
          </div>
          <label>
            Finance price increase (%){" "}
            <span className="hint">covers the lender&apos;s fee; 0 if the price is the same</span>
            <input name="markup" inputMode="decimal" maxLength={5} defaultValue={pct(pricing.financeFactor - 1)} />
          </label>
          <label>
            Disclosure shown under the estimate
            <textarea name="disclosure" rows={4} maxLength={800} defaultValue={content.financeDisclosure} />
          </label>
        </div>
        <p className="muted small">
          Applying for financing from inside the app (for example through GreenSky) needs a lender partnership and is a
          later step. For now, the presentation shows estimates only.
        </p>
        <div className="form-actions">
          <button className="btn btn-primary btn-sm" type="submit">
            Save
          </button>
        </div>
      </form>
    </SetupFrame>
  );
}
