import { redirect } from "next/navigation";
import { ROLE_LABELS, isRole } from "@reroof/auth";
import { divisionAccess } from "@reroof/db";
import { readErrors } from "@/components/onboarding";
import { Shell } from "@/components/shell";
import { db, requireUser, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";
type Props = { searchParams: Promise<Record<string, string | undefined>> };

const NOTICES: Record<string, string> = {
  on: "Turned on. Use the Switch button next to the division name at the top to move between them.",
  off: "Turned off. Its jobs and customers are kept; nobody can open them until you turn it back on.",
  saved: "Saved.",
};

/** Owner only: which divisions the company runs, and who can use each one. */
export default async function DivisionsSettingsPage({ searchParams }: Props) {
  const user = await requireUser();
  if (user.role !== "owner") redirect("/");
  const query = await searchParams;
  const [branding, access] = await Promise.all([tenantBranding(user.tenantId), divisionAccess(db(), user.tenantId)]);
  const errors = readErrors(query.e);
  const active = access.divisions.filter((d) => d.active);

  return (
    <Shell user={user} branding={branding} section="divisionsettings" title="Divisions">
      <p className="muted">
        Each division has its own pipeline, customers, crews and pricing. Turn on the ones your company runs, then pick
        who on your team can work in each.
      </p>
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
      <section className="panel">
        <h2 className="section-title">Your divisions</h2>
        <ul className="status-list">
          {access.divisions.map((d) => (
            <li key={d.division} className="div-row">
              <span>
                <strong>{d.label}</strong>{" "}
                <span className={d.active ? "status-ok small" : "muted small"}>{d.active ? "On" : "Off"}</span>
              </span>
              <form method="post" action="/api/settings/divisions">
                <input type="hidden" name="action" value={d.active ? "off" : "on"} />
                <input type="hidden" name="division" value={d.division} />
                <button
                  className={`btn btn-sm ${d.active ? "btn-quiet" : "btn-primary"}`}
                  type="submit"
                  disabled={d.active && active.length === 1}
                  title={d.active && active.length === 1 ? "At least one division has to stay on." : undefined}
                >
                  {d.active ? "Turn off" : "Turn on"}
                </button>
              </form>
            </li>
          ))}
        </ul>
      </section>
      {active.length > 0 && (
        <section className="panel">
          <h2 className="section-title">Who can use each division</h2>
          <p className="muted small">
            Crews get the division of the crew they&apos;re on. &ldquo;Search all&rdquo; lets someone find a customer in
            every division from one search bar.
          </p>
          <table className="lines">
            <thead>
              <tr>
                <th>Person</th>
                {active.map((d) => (
                  <th key={d.division}>{d.label}</th>
                ))}
                <th>Search all</th>
              </tr>
            </thead>
            <tbody>
              {access.people.map((p) => (
                <tr key={p.userId}>
                  <td>
                    {p.name} <span className="muted small">{isRole(p.role) ? ROLE_LABELS[p.role] : p.role}</span>
                  </td>
                  {active.map((d) => {
                    const has = p.divisions.includes(d.division);
                    return (
                      <td key={d.division}>
                        <form method="post" action="/api/settings/divisions">
                          <input type="hidden" name="action" value={has ? "revoke" : "grant"} />
                          <input type="hidden" name="division" value={d.division} />
                          <input type="hidden" name="user" value={p.userId} />
                          <button
                            className={`chip-toggle ${has ? "is-on" : ""}`}
                            type="submit"
                            aria-pressed={has}
                            disabled={p.userId === user.userId && has && p.divisions.length === 1}
                          >
                            {has ? "✓ Yes" : "No"}
                          </button>
                        </form>
                      </td>
                    );
                  })}
                  <td>
                    <form method="post" action="/api/settings/divisions">
                      <input type="hidden" name="action" value="search" />
                      <input type="hidden" name="user" value={p.userId} />
                      <input type="hidden" name="allowed" value={p.searchAll ? "0" : "1"} />
                      <button
                        className={`chip-toggle ${p.searchAll ? "is-on" : ""}`}
                        type="submit"
                        aria-pressed={p.searchAll}
                      >
                        {p.searchAll ? "✓ Yes" : "No"}
                      </button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </Shell>
  );
}
