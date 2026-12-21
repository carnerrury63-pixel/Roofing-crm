import { redirect } from "next/navigation";
import { can } from "@reroof/auth";
import { listStatuses, type WorkflowStatus } from "@reroof/db";
import { STAGE_LABELS, type Stage } from "@reroof/workflow";
import { readErrors } from "@/components/onboarding";
import { Shell } from "@/components/shell";
import { inDivision, requireUser, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";
type Props = { searchParams: Promise<Record<string, string | undefined>> };

/** Stages in the order a job goes through them; Lost can't hold statuses. */
const STAGE_ORDER = (Object.keys(STAGE_LABELS) as Stage[]).filter((s) => s !== "lost");

const NOTICES: Record<string, string> = {
  saved: "Status saved.",
  retired: "Status removed. Jobs that had it go back to no status.",
};

export default async function StatusesPage({ searchParams }: Props) {
  const user = await requireUser();
  if (!can(user.role, "settings.manage")) redirect("/");
  const query = await searchParams;
  const [branding, statuses] = await Promise.all([
    tenantBranding(user.tenantId),
    inDivision(user, (tx) => listStatuses(tx)),
  ]);
  const errors = readErrors(query.e);
  const byStage = new Map<Stage, WorkflowStatus[]>();
  for (const s of statuses) byStage.set(s.stage, [...(byStage.get(s.stage) ?? []), s]);

  return (
    <Shell user={user} branding={branding} section="statuses" title="Statuses and checklists">
      <p className="muted">
        Add your own statuses under any stage, like &ldquo;Waiting on HOA&rdquo; under Sold, each with a checklist your
        team ticks off on the job page. They show on the pipeline cards. They never skip a stage&apos;s required steps.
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
        <h2 className="section-title">Add a status</h2>
        <StatusForm />
      </section>

      {STAGE_ORDER.filter((st) => byStage.has(st)).map((st) => {
        const list = byStage.get(st) ?? [];
        return (
          <section key={st} className="panel status-stage">
            <h2 className="section-title">Under {STAGE_LABELS[st]}</h2>
            <ul className="status-list">
              {list.map((s, i) => (
                <li key={s.id}>
                  <details>
                    <summary>
                      <strong>{s.label}</strong>
                      <span className="muted small">
                        {s.checklist.length === 0
                          ? "No checklist"
                          : `${s.checklist.length} checklist item${s.checklist.length === 1 ? "" : "s"}`}
                      </span>
                    </summary>
                    <StatusForm status={s} />
                    <div className="status-actions">
                      {i > 0 && <Act id={s.id} action="up" label="Move up" />}
                      {i < list.length - 1 && <Act id={s.id} action="down" label="Move down" />}
                      <Act id={s.id} action="retire" label="Remove" />
                    </div>
                  </details>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      {statuses.length === 0 && (
        <div className="empty">
          <strong>No statuses yet</strong>
          Jobs show their stage until you add statuses.
        </div>
      )}
    </Shell>
  );
}

function StatusForm({ status }: { status?: WorkflowStatus }) {
  return (
    <form className="form-grid status-form" method="post" action="/api/settings/statuses">
      <input type="hidden" name="action" value="save" />
      {status && <input type="hidden" name="id" value={status.id} />}
      <label>
        Name
        <input name="label" required maxLength={40} defaultValue={status?.label ?? ""} placeholder="Waiting on HOA" />
      </label>
      <label>
        Under stage
        <select name="stage" defaultValue={status?.stage ?? "sold"}>
          {STAGE_ORDER.map((st) => (
            <option key={st} value={st}>
              {STAGE_LABELS[st]}
            </option>
          ))}
        </select>
      </label>
      <label className="span-2">
        Checklist, one item per line (optional)
        <textarea
          name="checklist"
          rows={4}
          maxLength={3000}
          defaultValue={status?.checklist.join("\n") ?? ""}
          placeholder={"HOA form sent\nHOA approval received"}
        />
      </label>
      <div className="form-actions span-2">
        <button className="btn btn-primary btn-sm" type="submit">
          {status ? "Save changes" : "Add status"}
        </button>
      </div>
    </form>
  );
}

function Act({ id, action, label }: { id: string; action: string; label: string }) {
  return (
    <form method="post" action="/api/settings/statuses">
      <input type="hidden" name="action" value={action} />
      <input type="hidden" name="id" value={id} />
      <button className="link-btn" type="submit">
        {label}
      </button>
    </form>
  );
}
