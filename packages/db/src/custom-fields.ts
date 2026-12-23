// Each company's own extra job fields: text, number, date, yes/no, or a pick list. Up to 15 in use per division.
import type { TenantTx } from "./tenant-db.js";

export const FIELD_KINDS = ["text", "number", "date", "yes_no", "choice"] as const;
export type FieldKind = (typeof FIELD_KINDS)[number];
export const FIELD_KIND_LABELS: Record<FieldKind, string> = {
  text: "Text",
  number: "Number",
  date: "Date",
  yes_no: "Yes / no",
  choice: "Pick from a list",
};
export const MAX_FIELDS = 15;

export type CustomField = {
  id: string;
  label: string;
  kind: FieldKind;
  choices: string[];
  sort: number;
  active: boolean;
};

type Row = { id: string; label: string; kind: FieldKind; choices: string[]; sort: number; active: boolean };

export async function listCustomFields(tx: TenantTx, opts: { includeOff?: boolean } = {}): Promise<CustomField[]> {
  return tx.query<Row>(
    `SELECT id, label, kind, choices, sort, active FROM custom_fields
      ${opts.includeOff ? "" : "WHERE active"} ORDER BY active DESC, sort, created_at`,
  );
}

const cleanChoices = (raw: string) =>
  [
    ...new Set(
      raw
        .split(/\r?\n|,/)
        .map((c) => c.trim().replace(/\s+/g, " ").slice(0, 60))
        .filter(Boolean),
    ),
  ].slice(0, 20);

/** Adds or changes a field. Changing a field's kind isn't allowed once made, so filled-in values stay valid. */
export async function saveCustomField(
  tx: TenantTx,
  input: { id: string | null; label: string; kind: string; choices: string; sort: number },
  actor: string,
): Promise<string | null> {
  const label = input.label.trim().replace(/\s+/g, " ").slice(0, 60);
  if (!label) return "Give the field a name.";
  const sort = Number.isInteger(input.sort) ? Math.max(0, Math.min(999, input.sort)) : 0;
  if (input.id) {
    const f = await tx.one<Row>("SELECT id, label, kind, choices, sort, active FROM custom_fields WHERE id = $1", [
      input.id,
    ]);
    if (!f) return "That field wasn't found.";
    const choices = f.kind === "choice" ? cleanChoices(input.choices) : [];
    if (f.kind === "choice" && choices.length < 2) return "A pick list needs at least two choices.";
    const clash = await tx.one("SELECT 1 FROM custom_fields WHERE active AND lower(label) = lower($1) AND id <> $2", [
      label,
      f.id,
    ]);
    if (clash) return "There's already a field with that name.";
    await tx.query("UPDATE custom_fields SET label = $2, choices = $3, sort = $4 WHERE id = $1", [
      f.id,
      label,
      choices,
      sort,
    ]);
    await tx.query(
      "INSERT INTO audit_log (actor_user_id, action, entity, entity_id, data) VALUES ($1, 'custom_field.changed', 'settings', NULL, $2)",
      [actor, JSON.stringify({ id: f.id, label, choices })],
    );
    return null;
  }
  if (!(FIELD_KINDS as readonly string[]).includes(input.kind)) return "Pick what kind of field it is.";
  const kind = input.kind as FieldKind;
  const choices = kind === "choice" ? cleanChoices(input.choices) : [];
  if (kind === "choice" && choices.length < 2) return "A pick list needs at least two choices, one per line.";
  const count = await tx.one<{ n: number }>("SELECT count(*)::int AS n FROM custom_fields WHERE active");
  if ((count?.n ?? 0) >= MAX_FIELDS) return `You can have up to ${MAX_FIELDS} fields. Turn one off first.`;
  const clash = await tx.one("SELECT 1 FROM custom_fields WHERE active AND lower(label) = lower($1)", [label]);
  if (clash) return "There's already a field with that name.";
  await tx.query("INSERT INTO custom_fields (label, kind, choices, sort, created_by) VALUES ($1, $2, $3, $4, $5)", [
    label,
    kind,
    choices,
    sort,
    actor,
  ]);
  await tx.query(
    "INSERT INTO audit_log (actor_user_id, action, entity, entity_id, data) VALUES ($1, 'custom_field.added', 'settings', NULL, $2)",
    [actor, JSON.stringify({ label, kind, choices })],
  );
  return null;
}

/** Turns a field off (hidden, values kept) or back on. */
export async function setCustomFieldActive(
  tx: TenantTx,
  id: string,
  active: boolean,
  actor: string,
): Promise<string | null> {
  const f = await tx.one<Row>("SELECT id, label, kind, choices, sort, active FROM custom_fields WHERE id = $1", [id]);
  if (!f) return "That field wasn't found.";
  if (active && !f.active) {
    const count = await tx.one<{ n: number }>("SELECT count(*)::int AS n FROM custom_fields WHERE active");
    if ((count?.n ?? 0) >= MAX_FIELDS) return `You can have up to ${MAX_FIELDS} fields. Turn one off first.`;
    const clash = await tx.one("SELECT 1 FROM custom_fields WHERE active AND lower(label) = lower($1)", [f.label]);
    if (clash) return "Another field in use has the same name.";
  }
  await tx.query("UPDATE custom_fields SET active = $2 WHERE id = $1", [id, active]);
  await tx.query(
    "INSERT INTO audit_log (actor_user_id, action, entity, entity_id, data) VALUES ($1, $2, 'settings', NULL, $3)",
    [actor, active ? "custom_field.on" : "custom_field.off", JSON.stringify({ id, label: f.label })],
  );
  return null;
}

/** A job's values for the fields in use, as strings ready to show or edit. */
export async function jobCustomValues(tx: TenantTx, jobId: string): Promise<Record<string, string>> {
  const r = await tx.one<{ custom_values: Record<string, unknown> }>("SELECT custom_values FROM jobs WHERE id = $1", [
    jobId,
  ]);
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(r?.custom_values ?? {})) if (typeof v === "string") out[k] = v;
  return out;
}

/** Checks one value against its field. Returns the cleaned value ("" = empty) or an error. */
export function cleanFieldValue(
  f: Pick<CustomField, "label" | "kind" | "choices">,
  raw: string,
): { value: string } | { error: string } {
  const v = raw.trim();
  if (v === "") return { value: "" };
  switch (f.kind) {
    case "text":
      return { value: v.replace(/\s+/g, " ").slice(0, 500) };
    case "number": {
      const t = v.replace(/[$,\s]/g, "");
      if (!/^-?\d+(\.\d+)?$/.test(t) || Math.abs(Number(t)) > 1e12) return { error: `${f.label} must be a number.` };
      return { value: String(Number(t)) };
    }
    case "date":
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(`${v}T00:00:00Z`)))
        return { error: `${f.label} must be a date.` };
      return { value: v };
    case "yes_no":
      if (v !== "yes" && v !== "no") return { error: `${f.label} must be yes or no.` };
      return { value: v };
    case "choice":
      if (!f.choices.includes(v)) return { error: `Pick one of the choices for ${f.label}.` };
      return { value: v };
  }
}

/**
 * Saves a job's values for the fields in use. Fields not sent are left as they were; values of fields that are off
 * are kept. Returns problems, or [] when saved.
 */
export async function setJobCustomValues(
  tx: TenantTx,
  jobId: string,
  values: Record<string, string>,
  actor: string,
): Promise<string[]> {
  const fields = await listCustomFields(tx);
  const byId = new Map(fields.map((f) => [f.id, f]));
  const problems: string[] = [];
  const clean: Record<string, string> = {};
  for (const [id, raw] of Object.entries(values)) {
    const f = byId.get(id);
    if (!f) continue;
    const r = cleanFieldValue(f, raw);
    if ("error" in r) problems.push(r.error);
    else clean[id] = r.value;
  }
  if (problems.length) return problems;
  const before = await jobCustomValues(tx, jobId);
  const merged = { ...before, ...clean };
  const next: Record<string, string> = Object.fromEntries(Object.entries(merged).filter(([, v]) => v !== ""));
  const updated = await tx.one("UPDATE jobs SET custom_values = $2, updated_at = now() WHERE id = $1 RETURNING id", [
    jobId,
    JSON.stringify(next),
  ]);
  if (!updated) return ["That job wasn't found."];
  const changed = Object.keys({ ...before, ...next }).filter((k) => before[k] !== next[k] && byId.has(k));
  if (changed.length)
    await tx.query(
      "INSERT INTO audit_log (actor_user_id, action, entity, entity_id, data) VALUES ($1, 'job.custom_fields', 'job', $2, $3)",
      [
        actor,
        jobId,
        JSON.stringify(
          Object.fromEntries(
            changed.map((k) => [byId.get(k)?.label ?? k, { from: before[k] ?? "", to: next[k] ?? "" }]),
          ),
        ),
      ],
    );
  return [];
}

/** How a value reads on screen. */
export function showFieldValue(f: Pick<CustomField, "kind">, v: string | undefined): string {
  if (!v) return "";
  if (f.kind === "yes_no") return v === "yes" ? "Yes" : "No";
  if (f.kind === "date")
    return new Date(`${v}T12:00:00Z`).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      timeZone: "UTC",
    });
  if (f.kind === "number") return Number(v).toLocaleString("en-US");
  return v;
}
