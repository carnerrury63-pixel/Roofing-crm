import { doorLeads } from "@reroof/db";
import { STAGE_LABELS, type Stage } from "@reroof/workflow";
import { CanvassFrame } from "@/components/canvass-frame";
import { requireCanvasser } from "@/lib/canvass";
import { inDivision, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";

/** Leads this person got by knocking. */
export default async function CanvassLeadsPage() {
  const user = await requireCanvasser();
  const [branding, leads] = await Promise.all([
    tenantBranding(user.tenantId),
    inDivision(user, (tx) => doorLeads(tx, user.userId)),
  ]);
  return (
    <CanvassFrame tab="leads" branding={branding}>
      <h1>My leads from doors</h1>
      {leads.length === 0 ? (
        <p className="muted">None yet. Tap a door on the map, then Interested, Inspection or Appointment.</p>
      ) : (
        <ul className="cv-list">
          {leads.map((l) => (
            <li key={l.jobId}>
              <a className="cv-line" href={`/jobs/${l.jobId}`}>
                <strong>{l.name}</strong>
                <small>
                  {l.address}, {l.city}
                </small>
              </a>
              <span className="pill">{STAGE_LABELS[l.stage as Stage] ?? l.stage}</span>
            </li>
          ))}
        </ul>
      )}
    </CanvassFrame>
  );
}
