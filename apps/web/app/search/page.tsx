import { redirect } from "next/navigation";
import { SuggestBox } from "@/components/suggest-box";
import { DIVISION_LABELS, searchAllDivisions } from "@reroof/db";
import { STAGE_LABELS, type Stage } from "@reroof/workflow";
import { Shell } from "@/components/shell";
import { inDivision, requireUser, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<Record<string, string | undefined>> };

/** The unlocked search: customers in every division. Only for people with the switch on. */
export default async function SearchAllPage({ searchParams }: Props) {
  const user = await requireUser();
  if (!user.canSearchAllDivisions) redirect("/");
  const term = ((await searchParams).q ?? "").trim().slice(0, 100);

  const [branding, results] = await Promise.all([
    tenantBranding(user.tenantId),
    term.length >= 2 ? inDivision(user, (tx) => searchAllDivisions(tx, { userId: user.userId, term })) : [],
  ]);
  const labels = new Map(user.divisions.map((d) => [d.division, d.label]));

  return (
    <Shell user={user} branding={branding} section="search" title="Search all divisions">
      <form className="toolbar" role="search" action="/search">
        <div className="search search-wide">
          <SuggestBox
            name="q"
            defaultValue={term}
            placeholder="Name, street, phone, email or job #"
            inputProps={{ "aria-label": "Search customers", maxLength: 100 }}
            autoFocus
          />
        </div>
        <button className="btn btn-primary btn-sm" type="submit">
          Search
        </button>
      </form>
      <p className="muted small">Searches Roofing and Restoration together. Every search is logged.</p>

      {term.length < 2 ? null : results.length === 0 ? (
        <div className="empty">
          <strong>Nobody found</strong>
          Try part of the name, the street, or the last 4 digits of the phone.
        </div>
      ) : (
        <ul className="results">
          {results.map((r) => {
            const hasAccess = labels.has(r.division);
            const inside = r.division === user.division;
            return (
              <li key={r.jobId} className="result">
                <div className="result-main">
                  <span className="division-chip" data-division={r.division}>
                    {labels.get(r.division) ?? DIVISION_LABELS[r.division]}
                  </span>
                  <span className="card-name">{r.customerName}</span>
                  <span className="card-addr">
                    {r.street}, {r.city}
                  </span>
                  <span className="card-meta">
                    <span className="pill">{STAGE_LABELS[r.stage as Stage] ?? r.stage}</span>
                    {r.jobNumber !== null && <span className="mono">#{r.jobNumber}</span>}
                  </span>
                </div>
                {inside ? (
                  <a className="btn btn-quiet btn-sm" href={`/jobs/${r.jobId}`}>
                    Open
                  </a>
                ) : hasAccess ? (
                  <form method="post" action="/api/division">
                    <input type="hidden" name="division" value={r.division} />
                    <input type="hidden" name="next" value={`/jobs/${r.jobId}`} />
                    <button className="btn btn-quiet btn-sm" type="submit">
                      Open in {labels.get(r.division)}
                    </button>
                  </form>
                ) : (
                  <span className="muted small">No access to this division</span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Shell>
  );
}
