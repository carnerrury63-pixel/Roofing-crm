import { redirect } from "next/navigation";
import { can } from "@reroof/auth";
import { listCrews } from "@reroof/db";
import { readErrors } from "@/components/onboarding";
import { Shell } from "@/components/shell";
import { todayIn } from "@/lib/jobs";
import { inDivision, requireUser, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";
type Props = { searchParams: Promise<Record<string, string | undefined>> };

const phone = (p: string | null) => (p ? p.replace(/^\+1(\d{3})(\d{3})(\d{4})$/, "($1) $2-$3") : "");
const date = (d: string) =>
  new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" }).format(
    new Date(`${d}T00:00:00Z`),
  );
const NOTICES: Record<string, string> = {
  saved: "Crew saved.",
  retired: "Crew removed from the list. Their past jobs keep their history.",
  member: 'Added. Tap "Sign-in link" next to their name and text it to them to get them on the app.',
  removed: "Removed from the crew.",
};

export default async function CrewsPage({ searchParams }: Props) {
  const user = await requireUser();
  if (!can(user.role, "crew.manage")) redirect("/");
  const query = await searchParams;
  const [branding, crews] = await Promise.all([
    tenantBranding(user.tenantId),
    inDivision(user, async (tx) => {
      const tz = await tx.one<{ time_zone: string }>("SELECT time_zone FROM tenant_settings");
      return listCrews(tx, todayIn(tz?.time_zone ?? "America/Chicago"));
    }),
  ]);
  const errors = readErrors(query.e);

  return (
    <Shell user={user} branding={branding} section="crews" title="Crews">
      {query.m && NOTICES[query.m] && <p className="notice notice-ok">{NOTICES[query.m]}</p>}
      {errors.length > 0 && (
        <div className="notice notice-error" role="alert">
          <ul className="tight">
            {errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </div>
      )}
      {crews.length === 0 && (
        <div className="empty">
          <strong>No crews yet</strong>
          Add your first crew below. Assign crews to jobs from the job page.
        </div>
      )}
      <div className="crew-grid">
        {crews.map((c) => (
          <section key={c.id} className="panel crew">
            <div className="panel-head">
              <h2 className="section-title">{c.name}</h2>
              <span className="muted small">
                {c.isSubcontractor ? "Subcontractor" : "In-house"} · {c.upcomingJobs} upcoming
              </span>
            </div>
            {c.coi !== "none" && c.coiExpiresOn && (
              <p className={`coi coi-${c.coi}`}>
                {c.coi === "expired"
                  ? `Insurance (COI) expired ${date(c.coiExpiresOn)}. They can still work; ask for a new certificate.`
                  : c.coi === "soon"
                    ? `Insurance (COI) expires ${date(c.coiExpiresOn)}. Ask for the renewal.`
                    : `Insurance (COI) good through ${date(c.coiExpiresOn)}.`}
              </p>
            )}
            {c.coi === "none" && c.isSubcontractor && <p className="coi coi-soon">No insurance (COI) date on file.</p>}
            {c.contactPhone && <p className="muted small">Office: {phone(c.contactPhone)}</p>}
            <ul className="crew-members">
              {c.members.map((m) => (
                <li key={m.userId}>
                  <span>
                    {m.name}
                    {m.isLead && <span className="pill">Lead</span>}
                    <span className="muted small">
                      {" "}
                      {phone(m.phone)} · {m.locale === "es" ? "Español" : "English"}
                    </span>
                  </span>
                  <span className="member-actions">
                    <form method="post" action="/api/crews">
                      <input type="hidden" name="action" value="link" />
                      <input type="hidden" name="crew" value={c.id} />
                      <input type="hidden" name="user" value={m.userId} />
                      <button className="link-btn" type="submit">
                        Sign-in link
                      </button>
                    </form>
                    <form method="post" action="/api/crews">
                      <input type="hidden" name="action" value="remove-member" />
                      <input type="hidden" name="crew" value={c.id} />
                      <input type="hidden" name="user" value={m.userId} />
                      <button className="link-btn" type="submit">
                        Remove
                      </button>
                    </form>
                  </span>
                </li>
              ))}
              {c.members.length === 0 && <li className="muted small">No one on this crew yet.</li>}
            </ul>
            <details className="redo">
              <summary>Add a crew member</summary>
              <form className="form-grid" method="post" action="/api/crews">
                <input type="hidden" name="action" value="member" />
                <input type="hidden" name="crew" value={c.id} />
                <label>
                  Name
                  <input name="name" required maxLength={80} />
                </label>
                <label>
                  Mobile <span className="hint">they sign in with it</span>
                  <input name="phone" type="tel" required maxLength={30} />
                </label>
                <label>
                  Language
                  <select name="locale" defaultValue="en">
                    <option value="en">English</option>
                    <option value="es">Español</option>
                  </select>
                </label>
                <label className="check">
                  <input type="checkbox" name="lead" value="1" /> Crew lead
                </label>
                <div className="span-2 form-actions">
                  <button className="btn btn-primary btn-sm" type="submit">
                    Add
                  </button>
                </div>
              </form>
            </details>
            <details className="redo">
              <summary>Edit crew</summary>
              <CrewForm crew={c} />
              <form method="post" action="/api/crews" className="form-actions">
                <input type="hidden" name="action" value="retire" />
                <input type="hidden" name="crew" value={c.id} />
                <button className="link-btn" type="submit">
                  Remove this crew from the list
                </button>
              </form>
            </details>
          </section>
        ))}
      </div>
      <section className="panel">
        <h2 className="section-title">Add a crew</h2>
        <CrewForm crew={null} />
      </section>
    </Shell>
  );
}

function CrewForm({
  crew,
}: {
  crew: {
    id: string;
    name: string;
    isSubcontractor: boolean;
    contactPhone: string | null;
    coiExpiresOn: string | null;
    notes: string;
  } | null;
}) {
  return (
    <form className="form-grid" method="post" action="/api/crews">
      <input type="hidden" name="action" value="save" />
      {crew && <input type="hidden" name="crew" value={crew.id} />}
      <label>
        Crew name
        <input name="name" required maxLength={80} defaultValue={crew?.name ?? ""} placeholder="Reyes Roofing" />
      </label>
      <label>
        Type
        <select name="sub" defaultValue={crew && !crew.isSubcontractor ? "no" : "yes"}>
          <option value="yes">Subcontractor</option>
          <option value="no">In-house</option>
        </select>
      </label>
      <label>
        Office phone <span className="hint">optional</span>
        <input name="phone" type="tel" maxLength={30} defaultValue={phone(crew?.contactPhone ?? null)} />
      </label>
      <label>
        Insurance (COI) expires <span className="hint">we&apos;ll warn you; it never blocks the crew</span>
        <input name="coi" type="date" defaultValue={crew?.coiExpiresOn ?? ""} />
      </label>
      <label className="span-2">
        Notes <span className="hint">optional</span>
        <input name="notes" maxLength={500} defaultValue={crew?.notes ?? ""} />
      </label>
      <div className="span-2 form-actions">
        <button className="btn btn-primary btn-sm" type="submit">
          {crew ? "Save" : "Add crew"}
        </button>
      </div>
    </form>
  );
}
