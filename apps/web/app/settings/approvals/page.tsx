import { redirect } from "next/navigation";
import { can, ROLE_LABELS, type Role } from "@reroof/auth";
import { getApprovalRules } from "@reroof/db";
import { APPROVAL_ROLES, STAGE_LABELS, type Stage } from "@reroof/workflow";
import { Shell } from "@/components/shell";
import { inDivision, requireUser, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";
type Props = { searchParams: Promise<Record<string, string | undefined>> };

const STEPS: { stage: Stage; about: string }[] = [
  { stage: "ready", about: "Ready to schedule without the full deposit (financing, trusted customers)" },
  { stage: "claim_filed", about: "Claim filed before the claim details are in" },
  { stage: "closed", about: "Closed with money still owed (a write-off)" },
];

function RoleBoxes({ name, picked }: { name: string; picked: string[] }) {
  return (
    <div className="role-boxes">
      {APPROVAL_ROLES.map((r) => (
        <label key={r} className="check-line">
          <input
            type="checkbox"
            name={name}
            value={r}
            defaultChecked={r === "owner" || picked.includes(r)}
            disabled={r === "owner"}
          />
          {ROLE_LABELS[r as Role]}
          {r === "owner" && <span className="hint"> always</span>}
        </label>
      ))}
    </div>
  );
}

/** The company's own money and approval rules. The profit floor itself is under Pricing. */
export default async function ApprovalsPage({ searchParams }: Props) {
  const user = await requireUser();
  if (!can(user.role, "settings.manage")) redirect("/more");
  const query = await searchParams;
  const [rules, branding] = await Promise.all([
    inDivision(user, (tx) => getApprovalRules(tx)),
    tenantBranding(user.tenantId),
  ]);
  return (
    <Shell user={user} branding={branding} section="company" title="Money and approval rules">
      <p className="muted">
        Your company decides who can bend the usual rules. Every override, discount under the floor, credit and refund
        is saved with who did it and why. The profit floor itself is set under <a href="/settings/pricing">Pricing</a>.
      </p>
      {query.m === "saved" && <p className="notice notice-ok">Rules saved. They apply right away.</p>}
      <form className="stack" method="post" action="/api/settings/approvals">
        <section className="panel">
          <h2 className="section-title">Overriding a blocked step</h2>
          <p className="small muted">
            Who may push a job past a step whose requirement isn&apos;t met, with a written reason.
          </p>
          <RoleBoxes name="override_role" picked={rules.overrideRoles} />
          <p className="small">Which steps can be overridden:</p>
          <div className="role-boxes">
            {STEPS.map((s) => (
              <label key={s.stage} className="check-line">
                <input
                  type="checkbox"
                  name="override_stage"
                  value={s.stage}
                  defaultChecked={rules.overridableStages.includes(s.stage)}
                />
                {STAGE_LABELS[s.stage]} <span className="hint">{s.about}</span>
              </label>
            ))}
          </div>
        </section>
        <section className="panel">
          <h2 className="section-title">Discounts</h2>
          <p className="small muted">How far people outside the approver list may lower a quoted price.</p>
          <div className="role-boxes">
            <label className="check-line">
              <input type="radio" name="rep_discount" value="none" defaultChecked={rules.repDiscount === "none"} /> No
              discounts without an approver
            </label>
            <label className="check-line">
              <input
                type="radio"
                name="rep_discount"
                value="percent"
                defaultChecked={rules.repDiscount === "percent"}
              />{" "}
              Up to
              <input
                name="rep_pct"
                type="number"
                min={0}
                max={50}
                step={0.5}
                defaultValue={rules.repDiscountMaxPct}
                className="pct-input"
                aria-label="Most a rep may take off, in percent"
              />
              % off (never under the profit floor)
            </label>
            <label className="check-line">
              <input type="radio" name="rep_discount" value="floor" defaultChecked={rules.repDiscount === "floor"} />{" "}
              Down to the profit floor
            </label>
          </div>
          <p className="small">Who may approve a price under the profit floor (with a reason):</p>
          <RoleBoxes name="floor_role" picked={rules.belowFloorRoles} />
        </section>
        <section className="panel">
          <h2 className="section-title">Quotes</h2>
          <label>
            Quote prices are good for
            <span className="unit-input">
              <input name="quote_days" inputMode="numeric" defaultValue={String(rules.quoteValidDays)} />
              <span className="unit">days</span>
            </span>
          </label>
          <p className="small muted">
            After that the quote has to be built again at today&apos;s prices before it can be sold. 0 means quotes
            never expire. Once a job is sold, its quote is locked as the approved estimate.
          </p>
          <label className="check-line">
            <input type="checkbox" name="require_agreement" defaultChecked={rules.requireAgreement} /> A job can&apos;t
            be marked Sold until the homeowner signs the agreement in the CRM
          </label>
        </section>
        <section className="panel">
          <h2 className="section-title">Credits, refunds and overpayments</h2>
          <p className="small">Who may give a credit on a change order (and void change orders):</p>
          <RoleBoxes name="credit_role" picked={rules.creditRoles} />
          <p className="small">Who may record a refund to a homeowner:</p>
          <RoleBoxes name="refund_role" picked={rules.refundRoles} />
          <p className="small">When a homeowner pays more than owed:</p>
          <div className="role-boxes">
            <label className="check-line">
              <input type="radio" name="overpayment" value="confirm" defaultChecked={rules.overpayment === "confirm"} />{" "}
              Take it after the person confirms; the job can&apos;t close until it&apos;s refunded
            </label>
            <label className="check-line">
              <input type="radio" name="overpayment" value="block" defaultChecked={rules.overpayment === "block"} />{" "}
              Never record more than is owed
            </label>
          </div>
        </section>
        <div className="form-actions">
          <button className="btn btn-primary" type="submit">
            Save rules
          </button>
        </div>
      </form>
    </Shell>
  );
}
