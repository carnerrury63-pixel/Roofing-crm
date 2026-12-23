import { redirect } from "next/navigation";
import { can } from "@reroof/auth";
import { FIELD_KIND_LABELS, FIELD_KINDS, listCustomFields, MAX_FIELDS, type CustomField } from "@reroof/db";
import { readErrors } from "@/components/onboarding";
import { Shell } from "@/components/shell";
import { inDivision, requireUser, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";
type Props = { searchParams: Promise<{ m?: string; e?: string }> };

const DONE: Record<string, string> = {
  save: "Saved.",
  off: "Field turned off. What was filled in is kept, in case you turn it back on.",
  on: "Field turned back on.",
};

/** The company's own extra job fields. */
export default async function FieldsPage({ searchParams }: Props) {
  const user = await requireUser();
  if (!can(user.role, "settings.manage")) redirect("/");
  const q = await searchParams;
  const [branding, fields] = await Promise.all([
    tenantBranding(user.tenantId),
    inDivision(user, (tx) => listCustomFields(tx, { includeOff: true })),
  ]);
  const on = fields.filter((f) => f.active);
  const off = fields.filter((f) => !f.active);
  const errors = readErrors(q.e);
  return (
    <Shell user={user} branding={branding} section="fields" title="Job fields">
      <p className="muted">
        Add your own details to every job — like gate code, HOA, permit number or lead quality. They show under
        &ldquo;More details&rdquo; on each job. Up to {MAX_FIELDS} in use.
      </p>
      {q.m && DONE[q.m] && <p className="notice notice-ok">{DONE[q.m]}</p>}
      {errors.length > 0 && (
        <div className="notice notice-error" role="alert">
          {errors.map((e) => (
            <p key={e}>{e}</p>
          ))}
        </div>
      )}

      <section className="panel">
        <h2 className="section-title">
          Your fields ({on.length} of {MAX_FIELDS})
        </h2>
        {on.length === 0 && <p className="small muted">No fields yet.</p>}
        <ul className="status-list">
          {on.map((f) => (
            <FieldRow key={f.id} f={f} />
          ))}
        </ul>
      </section>

      {on.length < MAX_FIELDS && (
        <section className="panel">
          <h2 className="section-title">Add a field</h2>
          <form className="form-grid" method="post" action="/api/settings/fields">
            <input type="hidden" name="action" value="save" />
            <label>
              Name
              <input name="label" required maxLength={60} placeholder="Gate code" />
            </label>
            <label>
              Kind
              <select name="kind" defaultValue="text">
                {FIELD_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {FIELD_KIND_LABELS[k]}
                  </option>
                ))}
              </select>
            </label>
            <label className="span-2">
              Choices (only for &ldquo;Pick from a list&rdquo;, one per line)
              <textarea name="choices" rows={3} placeholder={"Hot\nWarm\nCold"} />
            </label>
            <label>
              Order
              <input name="sort" inputMode="numeric" defaultValue={on.length + 1} />
            </label>
            <div className="form-actions">
              <button className="btn btn-primary btn-sm" type="submit">
                Add field
              </button>
            </div>
          </form>
        </section>
      )}

      {off.length > 0 && (
        <section className="panel">
          <h2 className="section-title">Turned off</h2>
          <ul className="status-list">
            {off.map((f) => (
              <li key={f.id}>
                <span>
                  {f.label} <span className="small muted">· {FIELD_KIND_LABELS[f.kind]}</span>
                </span>
                <form method="post" action="/api/settings/fields">
                  <input type="hidden" name="action" value="on" />
                  <input type="hidden" name="id" value={f.id} />
                  <button className="btn btn-quiet btn-sm" type="submit">
                    Turn back on
                  </button>
                </form>
              </li>
            ))}
          </ul>
        </section>
      )}
    </Shell>
  );
}

function FieldRow({ f }: { f: CustomField }) {
  return (
    <li>
      <details>
        <summary>
          {f.label} <span className="small muted">· {FIELD_KIND_LABELS[f.kind]}</span>
          {f.kind === "choice" && <span className="small muted"> ({f.choices.join(", ")})</span>}
        </summary>
        <form className="form-grid" method="post" action="/api/settings/fields">
          <input type="hidden" name="action" value="save" />
          <input type="hidden" name="id" value={f.id} />
          <label>
            Name
            <input name="label" required maxLength={60} defaultValue={f.label} />
          </label>
          <label>
            Order
            <input name="sort" inputMode="numeric" defaultValue={f.sort} />
          </label>
          {f.kind === "choice" && (
            <label className="span-2">
              Choices, one per line
              <textarea name="choices" rows={4} defaultValue={f.choices.join("\n")} />
            </label>
          )}
          <div className="form-actions">
            <button className="btn btn-quiet btn-sm" type="submit">
              Save
            </button>
          </div>
        </form>
        <form method="post" action="/api/settings/fields">
          <input type="hidden" name="action" value="off" />
          <input type="hidden" name="id" value={f.id} />
          <button className="link-btn small" type="submit">
            Turn off this field
          </button>
        </form>
      </details>
    </li>
  );
}
