import type { TenantTx } from "./tenant-db.js";

/** Stages a status can sit under (every stage but Lost). Kept in step with the workflow package. */
const STAGES = [
  "lead",
  "needs_measurement",
  "measured",
  "presented",
  "sold",
  "claim_filed",
  "adjuster_meeting",
  "scope_received",
  "supplement",
  "ready",
  "scheduled",
  "in_progress",
  "complete",
  "invoiced",
  "depreciation_release",
  "closed",
] as const;
type Stage = (typeof STAGES)[number];

/**
 * A contractor's own statuses under a stage (for example "Waiting on HOA" under Sold),
 * each with an optional checklist. They organize work; they never replace a stage's gate.
 */
export type WorkflowStatus = {
  id: string;
  key: string;
  label: string;
  stage: Stage;
  checklist: string[];
  sortOrder: number;
  active: boolean;
};

type Row = {
  id: string;
  key: string;
  label: string;
  stage: Stage;
  checklist: string[];
  sort_order: number;
  active: boolean;
};

const toStatus = (r: Row): WorkflowStatus => ({
  id: r.id,
  key: r.key,
  label: r.label,
  stage: r.stage,
  checklist: r.checklist,
  sortOrder: r.sort_order,
  active: r.active,
});

export async function listStatuses(
  tx: TenantTx,
  options: { includeRetired?: boolean } = {},
): Promise<WorkflowStatus[]> {
  const rows = await tx.query<Row>(
    `SELECT id, key, label, stage, checklist, sort_order, active FROM workflow_statuses
      ${options.includeRetired ? "" : "WHERE active"} ORDER BY sort_order, lower(label)`,
  );
  return rows.map(toStatus);
}

export type StatusInput = { id?: string; label: string; stage: string; checklist: string };

const MAX_ITEMS = 20;

/** Adds or changes a status. Checklist items come one per line. Returns problems in plain words. */
export async function saveStatus(
  tx: TenantTx,
  input: StatusInput,
  actorUserId?: string,
): Promise<{ ok: true; id: string } | { ok: false; problems: string[] }> {
  const problems: string[] = [];
  const label = input.label.trim().replace(/\s+/g, " ");
  if (label.length === 0) problems.push("Give the status a name.");
  if (label.length > 40) problems.push("Keep the name under 40 characters.");
  if (!(STAGES as readonly string[]).includes(input.stage)) problems.push("Pick which stage it belongs under.");
  const items = [
    ...new Set(
      input.checklist
        .split(/\r?\n/)
        .map((s) => s.trim().replace(/\s+/g, " "))
        .filter(Boolean),
    ),
  ];
  if (items.length > MAX_ITEMS) problems.push(`Keep the checklist to ${MAX_ITEMS} items or fewer.`);
  if (items.some((i) => i.length > 120)) problems.push("Keep each checklist item under 120 characters.");
  if (problems.length > 0) return { ok: false, problems };

  const clash = await tx.one(
    "SELECT 1 FROM workflow_statuses WHERE active AND lower(label) = lower($1) AND id IS DISTINCT FROM $2::uuid",
    [label, input.id ?? null],
  );
  if (clash !== null) return { ok: false, problems: ["You already have a status with that name."] };

  let id = input.id;
  if (id) {
    const row = await tx.one<{ id: string; stage: string }>(
      "UPDATE workflow_statuses SET label = $2, stage = $3, checklist = $4 WHERE id = $1 RETURNING id, stage",
      [id, label, input.stage, items],
    );
    if (row === null) return { ok: false, problems: ["That status wasn't found."] };
  } else {
    // The key is an internal name, made from the label and kept unique.
    const base =
      label
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "")
        .slice(0, 30) || "status";
    let key = base;
    for (let n = 2; await tx.one("SELECT 1 FROM workflow_statuses WHERE key = $1", [key]); n++) key = `${base}-${n}`;
    const next = await tx.one<{ n: number }>(
      "SELECT COALESCE(max(sort_order), 0)::int + 10 AS n FROM workflow_statuses WHERE stage = $1",
      [input.stage],
    );
    const row = await tx.one<{ id: string }>(
      `INSERT INTO workflow_statuses (key, label, stage, checklist, sort_order) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [key, label, input.stage, items, next?.n ?? 10],
    );
    if (row === null) throw new Error("Status insert returned nothing.");
    id = row.id;
  }
  // A job keeps a status only while it's in that status's stage.
  await tx.query("UPDATE jobs SET status_id = NULL WHERE status_id = $1 AND stage <> $2", [id, input.stage]);
  await tx.query(
    "INSERT INTO audit_log (actor_user_id, action, entity, entity_id, data) VALUES ($1, 'status.saved', 'workflow_status', $2, $3)",
    [actorUserId ?? null, id, JSON.stringify({ label, stage: input.stage, items: items.length })],
  );
  return { ok: true, id };
}

/** Retires a status. Jobs using it go back to no status; their ticked items stay in history. */
export async function retireStatus(tx: TenantTx, id: string, actorUserId?: string): Promise<void> {
  await tx.query("UPDATE workflow_statuses SET active = false WHERE id = $1", [id]);
  await tx.query("UPDATE jobs SET status_id = NULL WHERE status_id = $1", [id]);
  await tx.query(
    "INSERT INTO audit_log (actor_user_id, action, entity, entity_id, data) VALUES ($1, 'status.retired', 'workflow_status', $2, '{}')",
    [actorUserId ?? null, id],
  );
}

/** Moves a status up or down among the others under the same stage. */
export async function moveStatus(tx: TenantTx, id: string, direction: "up" | "down"): Promise<void> {
  const me = await tx.one<{ stage: string }>("SELECT stage FROM workflow_statuses WHERE id = $1", [id]);
  if (me === null) return;
  const list = await tx.query<{ id: string }>(
    "SELECT id FROM workflow_statuses WHERE stage = $1 AND active ORDER BY sort_order, lower(label)",
    [me.stage],
  );
  const i = list.findIndex((s) => s.id === id);
  const j = direction === "up" ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= list.length) return;
  const order = list.map((s) => s.id);
  [order[i], order[j]] = [order[j] ?? "", order[i] ?? ""];
  for (const [n, sid] of order.entries()) {
    await tx.query("UPDATE workflow_statuses SET sort_order = $2 WHERE id = $1", [sid, (n + 1) * 10]);
  }
}

export type JobStatusView = {
  status: WorkflowStatus | null;
  choices: WorkflowStatus[];
  done: { item: string; doneAt: string; doneBy: string | null }[];
};

/** The job's status, the ones it could pick for its stage, and its ticked checklist items. */
export async function jobStatus(tx: TenantTx, jobId: string): Promise<JobStatusView | null> {
  const job = await tx.one<{ stage: Stage; status_id: string | null }>(
    "SELECT stage, status_id FROM jobs WHERE id = $1",
    [jobId],
  );
  if (job === null) return null;
  const choices = (await listStatuses(tx)).filter((s) => s.stage === job.stage);
  const status = choices.find((s) => s.id === job.status_id) ?? null;
  const done = status
    ? await tx.query<{ item: string; done_at: Date; name: string | null }>(
        `SELECT m.item, m.done_at, u.name FROM job_checklist_marks m LEFT JOIN users u ON u.id = m.done_by
          WHERE m.job_id = $1 AND m.status_id = $2`,
        [jobId, status.id],
      )
    : [];
  return {
    status,
    choices,
    done: done.map((d) => ({ item: d.item, doneAt: new Date(d.done_at).toISOString(), doneBy: d.name })),
  };
}

/** Sets a job's status; it must belong to the job's current stage. Empty clears it. */
export async function setJobStatus(
  tx: TenantTx,
  input: { jobId: string; statusId: string | null; actorUserId?: string },
): Promise<string | null> {
  const job = await tx.one<{ stage: string }>("SELECT stage FROM jobs WHERE id = $1", [input.jobId]);
  if (job === null) return "That job wasn't found.";
  if (input.statusId !== null) {
    const ok = await tx.one("SELECT 1 FROM workflow_statuses WHERE id = $1 AND stage = $2 AND active", [
      input.statusId,
      job.stage,
    ]);
    if (ok === null) return "That status isn't one for this job's stage.";
  }
  await tx.query("UPDATE jobs SET status_id = $2, updated_at = now() WHERE id = $1", [input.jobId, input.statusId]);
  await tx.query(
    "INSERT INTO audit_log (actor_user_id, action, entity, entity_id, data) VALUES ($1, 'job.status', 'job', $2, $3)",
    [input.actorUserId ?? null, input.jobId, JSON.stringify({ statusId: input.statusId })],
  );
  return null;
}

/** Ticks or unticks a checklist item on the job's current status. */
export async function setChecklistItem(
  tx: TenantTx,
  input: { jobId: string; item: string; done: boolean; actorUserId?: string },
): Promise<string | null> {
  const row = await tx.one<{ status_id: string | null; checklist: string[] | null }>(
    `SELECT j.status_id, s.checklist FROM jobs j LEFT JOIN workflow_statuses s ON s.id = j.status_id WHERE j.id = $1`,
    [input.jobId],
  );
  if (row === null || row.status_id === null || row.checklist === null) return "Pick a status first.";
  if (!row.checklist.includes(input.item)) return "That item isn't on this checklist.";
  if (input.done) {
    await tx.query(
      `INSERT INTO job_checklist_marks (job_id, status_id, item, done_by) VALUES ($1, $2, $3, $4)
       ON CONFLICT DO NOTHING`,
      [input.jobId, row.status_id, input.item, input.actorUserId ?? null],
    );
  } else {
    await tx.query("DELETE FROM job_checklist_marks WHERE job_id = $1 AND status_id = $2 AND item = $3", [
      input.jobId,
      row.status_id,
      input.item,
    ]);
  }
  return null;
}
