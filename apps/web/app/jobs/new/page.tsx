import { redirect } from "next/navigation";
import { LeadNameLookup, LeadStreetLookup } from "@/components/lead-lookup";
import { can } from "@reroof/auth";
import { Shell } from "@/components/shell";
import { requireUser, salesPeople, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<Record<string, string | undefined>> };

type Field = "name" | "phone" | "email" | "street" | "city" | "state" | "zip" | "track" | "source" | "locale" | "rep";

export default async function NewLeadPage({ searchParams }: Props) {
  const user = await requireUser();
  if (!can(user.role, "jobs.edit")) redirect("/");
  const params = await searchParams;
  const [branding, reps] = await Promise.all([tenantBranding(user.tenantId), salesPeople(user)]);

  // After a failed save the form comes back with what was typed and a message per field.
  let errors: Record<string, string> = {};
  let values: Record<string, string> = {};
  try {
    if (params.e) errors = JSON.parse(params.e) as Record<string, string>;
    if (params.v) values = JSON.parse(params.v) as Record<string, string>;
  } catch {
    errors = {};
    values = {};
  }
  const v = (k: Field) => (typeof values[k] === "string" ? values[k] : "");
  const err = (k: Field) =>
    errors[k] ? (
      <span className="field-error" id={`${k}-error`}>
        {errors[k]}
      </span>
    ) : null;
  const aria = (k: Field) => (errors[k] ? { "aria-invalid": true as const, "aria-describedby": `${k}-error` } : {});
  const defaultRep = v("rep") || (reps.some((r) => r.id === user.userId) ? user.userId : "");
  // Restoration put-back is insurance work, so new Restoration leads start as insurance.
  const track = v("track") || (user.division === "restoration" ? "insurance" : "retail");

  return (
    <Shell user={user} branding={branding} section="new" title="New lead">
      <form className="panel form-grid" method="post" action="/api/jobs">
        {Object.keys(errors).length > 0 && (
          <p className="notice notice-error span-2" role="alert">
            A few things need fixing below.
          </p>
        )}

        <fieldset className="span-2 seg-field">
          <legend>Job type</legend>
          <label className="seg-option">
            <input type="radio" name="track" value="retail" defaultChecked={track === "retail"} />
            Retail
          </label>
          <label className="seg-option">
            <input type="radio" name="track" value="insurance" defaultChecked={track === "insurance"} />
            Insurance
          </label>
          {err("track")}
        </fieldset>

        <h2 className="span-2 section-title">Homeowner</h2>
        <label className="span-2">
          Name
          <LeadNameLookup defaultValue={v("name")} invalid={Boolean(errors.name)} />
          {err("name")}
        </label>
        <label>
          Mobile phone <span className="hint">optional</span>
          <input name="phone" type="tel" inputMode="tel" maxLength={30} defaultValue={v("phone")} {...aria("phone")} />
          {err("phone")}
        </label>
        <label>
          Email <span className="hint">optional</span>
          <input name="email" type="email" maxLength={320} defaultValue={v("email")} {...aria("email")} />
          {err("email")}
        </label>
        <label>
          Language for messages
          <select name="locale" defaultValue={v("locale") || "en"}>
            <option value="en">English</option>
            <option value="es">Spanish</option>
          </select>
        </label>
        <label>
          Lead source
          <input name="source" maxLength={60} placeholder="Door knock, referral, website…" defaultValue={v("source")} />
        </label>
        <fieldset className="span-2 checks">
          <legend>Who found this lead?</legend>
          <label className="check-line">
            <input type="radio" name="origin" value="company" defaultChecked /> The company (website, ads, office)
          </label>
          <label className="check-line">
            <input type="radio" name="origin" value="self" /> The salesperson (door knock, their own referral)
          </label>
        </fieldset>

        <h2 className="span-2 section-title">Property</h2>
        <label className="span-2">
          Street address
          <LeadStreetLookup defaultValue={v("street")} invalid={Boolean(errors.street)} />
          {err("street")}
        </label>
        <label>
          City
          <input name="city" required maxLength={80} defaultValue={v("city")} {...aria("city")} />
          {err("city")}
        </label>
        <div className="pair">
          <label>
            State
            <input
              name="state"
              required
              maxLength={2}
              placeholder="TN"
              defaultValue={v("state")}
              style={{ textTransform: "uppercase" }}
              {...aria("state")}
            />
            {err("state")}
          </label>
          <label>
            ZIP
            <input name="zip" required inputMode="numeric" maxLength={5} defaultValue={v("zip")} {...aria("zip")} />
            {err("zip")}
          </label>
        </div>

        <h2 className="span-2 section-title">Assign</h2>
        <label className="span-2">
          Salesperson
          <select name="rep" defaultValue={defaultRep} {...aria("rep")}>
            <option value="">Nobody yet</option>
            {reps.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
          {err("rep")}
        </label>

        <div className="span-2 form-actions">
          <a className="btn btn-quiet" href="/">
            Cancel
          </a>
          <button className="btn btn-primary" type="submit">
            Save lead
          </button>
        </div>
      </form>
    </Shell>
  );
}
