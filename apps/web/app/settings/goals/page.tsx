import { redirect } from "next/navigation";
import { can } from "@reroof/auth";
import { getSalesGoals } from "@reroof/db";
import { readErrors } from "@/components/onboarding";
import { Shell } from "@/components/shell";
import { inDivision, requireUser, salesPeople, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";
type Props = { searchParams: Promise<{ m?: string; e?: string }> };

const dollars = (c: number | undefined | null) => (c ? String(Math.round(c / 100)) : "");

/** Monthly sales goals for the company and each salesperson. Home shows progress and pace against them. */
export default async function GoalsPage({ searchParams }: Props) {
  const user = await requireUser();
  if (!can(user.role, "settings.manage")) redirect("/");
  const q = await searchParams;
  const [branding, goals, people] = await Promise.all([
    tenantBranding(user.tenantId),
    inDivision(user, (tx) => getSalesGoals(tx)),
    salesPeople(user),
  ]);
  const errors = readErrors(q.e);
  return (
    <Shell user={user} branding={branding} section="goals" title="Sales goals">
      <p className="muted">
        Set a monthly sales goal for the company and for each salesperson. Home shows how the month is going and where
        today&apos;s pace will land. Leave a box empty for no goal.
      </p>
      {q.m === "saved" && <p className="notice notice-ok">Goals saved.</p>}
      {errors.length > 0 && (
        <div className="notice notice-error" role="alert">
          {errors.map((e) => (
            <p key={e}>{e}</p>
          ))}
        </div>
      )}
      <form className="panel form-grid" method="post" action="/api/settings/goals">
        <label className="span-2">
          Company goal, sold per month ($)
          <input name="company" inputMode="decimal" defaultValue={dollars(goals.companyCents)} placeholder="250000" />
        </label>
        {people.map((p) => (
          <label key={p.id}>
            {p.name} ($ per month)
            <input
              name={`rep_${p.id}`}
              inputMode="decimal"
              defaultValue={dollars(goals.reps[p.id])}
              placeholder="60000"
            />
          </label>
        ))}
        <div className="form-actions">
          <button className="btn btn-primary" type="submit">
            Save goals
          </button>
        </div>
      </form>
    </Shell>
  );
}
