import { redirect } from "next/navigation";
import { can } from "@reroof/auth";
import { companyIntegrations, currentMailbox, INTEGRATION_STATE_LABELS, type IntegrationState } from "@reroof/db";
import { Shell } from "@/components/shell";
import { roofScanOpenTo } from "@/lib/product";
import { inDivision, requireUser, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";

const STATE_CLASS: Record<IntegrationState, string> = {
  working: "status-ok",
  manual: "status-info",
  test: "status-wait",
  awaiting_approval: "status-wait",
  planned: "status-muted",
  off: "status-muted",
};

const LEGEND: [IntegrationState, string][] = [
  ["working", "connected and in use"],
  ["manual", "the built-in way that works today, no outside service needed"],
  ["test", "connected for testing only"],
  ["awaiting_approval", "needs the other company's approval or partnership first"],
  ["planned", "will be built; nothing to connect yet"],
  ["off", "turned off on purpose"],
];

/** Every outside connection, with its real status. Nothing is shown as working unless it really is. */
export default async function IntegrationsPage() {
  const user = await requireUser();
  if (!can(user.role, "settings.manage")) redirect("/");
  const [branding, groups] = await Promise.all([
    tenantBranding(user.tenantId),
    inDivision(user, async (tx) =>
      companyIntegrations(tx, {
        emailConnected: (await currentMailbox(tx)) !== null,
        smsConnected: false,
        roofScanOpen: roofScanOpenTo(user),
      }),
    ),
  ]);
  return (
    <Shell user={user} branding={branding} section="integrations" title="Integrations">
      <p className="muted">
        What RooferPrime connects to, and the honest status of each. Where a connection isn&apos;t ready, the built-in
        way to do the same job is shown.
      </p>
      <details className="small">
        <summary>What the labels mean</summary>
        <ul className="tight">
          {LEGEND.map(([s, text]) => (
            <li key={s}>
              <span className={STATE_CLASS[s]}>{INTEGRATION_STATE_LABELS[s]}</span>: {text}
            </li>
          ))}
        </ul>
      </details>
      {groups.map((g) => (
        <section className="panel" key={g.title}>
          <h2 className="section-title">{g.title}</h2>
          <ul className="int-list">
            {g.items.map((i) => (
              <li key={i.key} className="int-item">
                <div className="int-head">
                  <strong>{i.name}</strong>
                  <span className={STATE_CLASS[i.state]}>{INTEGRATION_STATE_LABELS[i.state]}</span>
                </div>
                <p className="small">{i.summary}</p>
                {i.needs && <p className="small muted">{i.needs}</p>}
                {i.activity && <p className="small">{i.activity}</p>}
                {i.problem && (
                  <p className="small warn-text" role="alert">
                    {i.problem}
                  </p>
                )}
                {(i.href || i.cost) && (
                  <p className="small">
                    {i.href && <a href={i.href}>Open</a>}
                    {i.href && i.cost && " · "}
                    {i.cost && <span className="muted">Cost: {i.cost}</span>}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </Shell>
  );
}
