import { redirect } from "next/navigation";
import { can, ROLE_LABELS, type Role } from "@reroof/auth";
import { getSubscription, identitiesForUsers, listTeam, OFFICE_ROLES, PROVIDER_LABEL } from "@reroof/db";
import { readErrors, SetupFrame } from "@/components/onboarding";
import { db, inDivision, requireUser, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";
type Props = { searchParams: Promise<Record<string, string | undefined>> };

const ROLE_HELP: Record<string, string> = {
  owner: "Everything, including settings and people",
  manager: "Everything except settings and people",
  sales: "Their own leads, quotes and presentations",
  production: "Jobs, orders, calendar, crews, project manager check-ins",
  office: "Jobs, orders, calendar, messages and books",
};

export default async function TeamStep({ searchParams }: Props) {
  const user = await requireUser();
  if (!can(user.role, "users.manage")) redirect("/");
  const query = await searchParams;
  const [branding, team, plan] = await Promise.all([
    tenantBranding(user.tenantId),
    inDivision(user, (tx) => listTeam(tx)),
    getSubscription(db(), user.tenantId),
  ]);
  const linked = await db().platform((tx) =>
    identitiesForUsers(
      tx,
      team.map((m) => m.userId),
    ),
  );
  const phone = (p: string | null) => (p ? p.replace(/^\+1(\d{3})(\d{3})(\d{4})$/, "($1) $2-$3") : "");

  return (
    <SetupFrame
      user={user}
      branding={branding}
      step="team"
      title="Your team"
      intro="Everyone in the office and in the field who uses the app (crews are set up separately). Each person gets a one-time link to sign in with their work email (or choose a password). Once someone signs in with their work email, shutting off that email account also shuts them out of the CRM."
      notice={query.m === "updated" ? "Saved." : null}
      errors={readErrors(query.e)}
    >
      <section className="panel">
        <h2 className="section-title">People ({team.length})</h2>
        {plan && (
          <p className={plan.usersUsed >= plan.userLimit ? "notice notice-warn" : "small muted"}>
            {plan.usersUsed} of {plan.userLimit} user licenses in use on your {plan.planName} plan. Crews don&apos;t
            count. Turning off someone who left frees their license and keeps their history.
          </p>
        )}
        <ul className="team-list">
          {team.map((m) => (
            <li key={m.userId} className={m.status === "disabled" ? "off" : undefined}>
              <div className="team-who">
                <strong>{m.name}</strong>
                <span className="muted small">
                  {m.title ? `${m.title} · ` : ""}
                  {ROLE_LABELS[m.role as Role] ?? m.role}
                  {m.status === "invited" ? " · hasn't signed in yet" : m.status === "disabled" ? " · access off" : ""}
                </span>
                <span className="muted small">{[m.email, phone(m.phone)].filter(Boolean).join(" · ")}</span>
                {(linked.get(m.userId) ?? []).map((i) => (
                  <span key={i.id} className={`small ${i.blockedAt ? "team-blocked" : "muted"}`}>
                    {i.blockedAt
                      ? `Locked out: their ${PROVIDER_LABEL[i.provider]} account (${i.email}) was shut off or stopped allowing the CRM`
                      : `Signs in with ${PROVIDER_LABEL[i.provider]} (${i.email})${i.canSend ? " · sends from this address" : ""}`}
                  </span>
                ))}
              </div>
              <form className="team-title" method="post" action="/api/onboarding/team-update">
                <input type="hidden" name="user" value={m.userId} />
                <input
                  name="title"
                  maxLength={60}
                  defaultValue={m.title}
                  placeholder="Title"
                  aria-label={`${m.name}'s title`}
                />
                <button className="btn btn-quiet btn-sm" type="submit">
                  Save title
                </button>
              </form>
              {m.userId !== user.userId && (
                <div className="team-actions">
                  {m.status === "invited" && (
                    <form method="post" action="/api/onboarding/team-update">
                      <input type="hidden" name="user" value={m.userId} />
                      <input type="hidden" name="who" value={m.name} />
                      <input type="hidden" name="relink" value="1" />
                      <button className="link-btn" type="submit">
                        New sign-up link
                      </button>
                    </form>
                  )}
                  {(linked.get(m.userId) ?? []).length > 0 && (
                    <form method="post" action="/api/onboarding/team-update">
                      <input type="hidden" name="user" value={m.userId} />
                      <input type="hidden" name="who" value={m.name} />
                      <input type="hidden" name="unlink" value="1" />
                      <button className="link-btn" type="submit">
                        Stop email sign-in
                      </button>
                    </form>
                  )}
                  <form method="post" action="/api/onboarding/team-update">
                    <input type="hidden" name="user" value={m.userId} />
                    <input type="hidden" name="status" value={m.status === "disabled" ? "active" : "disabled"} />
                    <button className="link-btn" type="submit">
                      {m.status === "disabled" ? "Turn access back on" : "Turn off access"}
                    </button>
                  </form>
                </div>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section className="panel">
        <h2 className="section-title">Add someone</h2>
        <form className="form-grid" method="post" action="/api/onboarding/team">
          <label>
            Name
            <input name="name" required maxLength={80} />
          </label>
          <label>
            Title <span className="hint">as you&apos;d put it on a business card</span>
            <input name="title" maxLength={60} placeholder="Project Manager" />
          </label>
          <label>
            Work email <span className="hint">they sign in with it</span>
            <input name="email" type="email" required maxLength={320} />
          </label>
          <label>
            Mobile
            <input name="phone" type="tel" maxLength={30} />
          </label>
          <fieldset className="span-2 role-pick">
            <legend>What they can do</legend>
            {OFFICE_ROLES.map((r) => (
              <label key={r} className="role-option">
                <input type="radio" name="role" value={r} defaultChecked={r === "sales"} />
                <span>
                  <strong>{ROLE_LABELS[r]}</strong>
                  <span className="muted small">{ROLE_HELP[r]}</span>
                </span>
              </label>
            ))}
          </fieldset>
          {user.divisions.length > 1 && (
            <fieldset className="span-2 seg-field">
              <legend>Divisions</legend>
              {user.divisions.map((d) => (
                <label key={d.division} className="seg-option">
                  <input
                    type="checkbox"
                    name="division"
                    value={d.division}
                    defaultChecked={d.division === user.division}
                  />
                  {d.label}
                </label>
              ))}
            </fieldset>
          )}
          <div className="span-2 form-actions">
            <button className="btn btn-primary btn-sm" type="submit">
              Add and get their sign-up link
            </button>
          </div>
        </form>
      </section>
    </SetupFrame>
  );
}
