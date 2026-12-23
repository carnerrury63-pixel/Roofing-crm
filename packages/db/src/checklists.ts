import { randomBytes } from "node:crypto";
import type { TenantTx } from "./tenant-db.js";

export const CHECKLIST_KINDS = ["inspection", "install"] as const;
export type ChecklistKind = (typeof CHECKLIST_KINDS)[number];
export type ChecklistItem = { id: string; label: string };

export const CHECKLIST_TITLES: Record<ChecklistKind, string> = {
  inspection: "Inspection checklist",
  install: "Install checklist",
};

/** What a company starts with until it writes its own. Install keeps the crew app's original keys. */
export const DEFAULT_CHECKLISTS: Record<ChecklistKind, ChecklistItem[]> = {
  inspection: [
    { id: "front_photo", label: "Photo of the front of the house" },
    { id: "roof_age_layers", label: "Roof age and number of layers" },
    { id: "shingle_type", label: "Current shingle type and color" },
    { id: "decking", label: "Soft spots or bad decking" },
    { id: "ventilation", label: "Ventilation (ridge, box, soffit)" },
    { id: "flashing_walls", label: "Flashing, chimney and wall lines" },
    { id: "penetrations", label: "Pipe boots and other penetrations" },
    { id: "gutters_drip", label: "Gutters and drip edge" },
    { id: "damage_photos", label: "Hail or wind damage photographed" },
    { id: "attic_interior", label: "Attic or interior leaks checked" },
  ],
  install: [
    { id: "tear_off", label: "Tear-off done" },
    { id: "dry_in", label: "Dried in" },
    { id: "shingles", label: "Shingles installed" },
    { id: "flashing", label: "Flashing and vents done" },
    { id: "cleanup", label: "Cleanup done" },
    { id: "final_walk", label: "Final walk" },
  ],
};

/** Restoration put-back starts with its own lists: the scope walk and the reconstruction steps. */
export const RESTORATION_CHECKLISTS: Record<ChecklistKind, ChecklistItem[]> = {
  inspection: [
    { id: "front_photo", label: "Photo of the front of the house" },
    { id: "dry_confirmed", label: "Mitigation done and house dry (readings noted)" },
    { id: "rooms_scanned", label: "Every affected room scanned" },
    { id: "damage_photos", label: "Damage photographed in each room" },
    { id: "materials_matched", label: "Flooring, paint and trim noted for matching" },
    { id: "contents", label: "Contents to move or protect noted" },
    { id: "hazards", label: "Age of home checked for asbestos or lead (before 1980)" },
    { id: "scope_reviewed", label: "Scope walked with the homeowner" },
  ],
  install: [
    { id: "protect", label: "Floors and contents protected" },
    { id: "demo", label: "Demo / tear-out done" },
    { id: "drywall_hung", label: "Drywall hung" },
    { id: "drywall_finished", label: "Drywall finished and sanded" },
    { id: "paint", label: "Paint done" },
    { id: "flooring", label: "Flooring installed" },
    { id: "trim_doors", label: "Trim and doors installed" },
    { id: "cleanup", label: "Final clean" },
    { id: "final_walk", label: "Final walkthrough with the homeowner" },
  ],
};

/** The lists a company starts with in this division until it writes its own. */
export function defaultChecklists(division: string | null): Record<ChecklistKind, ChecklistItem[]> {
  return division === "restoration" ? RESTORATION_CHECKLISTS : DEFAULT_CHECKLISTS;
}

export const CHECKLIST_MAX_ITEMS = 60;
const isKind = (k: unknown): k is ChecklistKind =>
  typeof k === "string" && (CHECKLIST_KINDS as readonly string[]).includes(k);

function parseItems(v: unknown): ChecklistItem[] | null {
  if (!Array.isArray(v)) return null;
  const out: ChecklistItem[] = [];
  for (const x of v) {
    if (
      x &&
      typeof x === "object" &&
      typeof (x as ChecklistItem).id === "string" &&
      typeof (x as ChecklistItem).label === "string"
    )
      out.push({ id: (x as ChecklistItem).id, label: (x as ChecklistItem).label });
  }
  return out;
}

/** The company's two lists (its own wording, or the starting ones). */
export async function getChecklists(tx: TenantTx): Promise<Record<ChecklistKind, ChecklistItem[]>> {
  const rows = await tx.query<{ kind: ChecklistKind; items: unknown }>("SELECT kind, items FROM company_checklists");
  const own = (k: ChecklistKind) => parseItems(rows.find((r) => r.kind === k)?.items);
  return {
    inspection: own("inspection") ?? defaultChecklists(tx.division).inspection,
    install: own("install") ?? defaultChecklists(tx.division).install,
  };
}

const slug = (label: string) =>
  label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "")
    .slice(0, 28) || "item";

/**
 * Saves one list from what was typed, one item per line. An item that keeps its wording keeps its
 * place in jobs already ticked; renamed or new items start unticked. Order is the order typed.
 */
export async function saveChecklist(
  tx: TenantTx,
  input: { kind: ChecklistKind; lines: string[]; actorUserId: string },
): Promise<string | null> {
  if (!isKind(input.kind)) return "Pick a checklist.";
  const labels: string[] = [];
  for (const raw of input.lines) {
    const label = raw
      .replace(/^[-*•\d.)\s]+/, "")
      .trim()
      .replace(/\s+/g, " ");
    if (!label) continue;
    if (label.length > 120) return `“${label.slice(0, 40)}…” is too long (120 characters at most).`;
    if (!labels.some((l) => l.toLowerCase() === label.toLowerCase())) labels.push(label);
  }
  if (labels.length === 0) return "Add at least one item.";
  if (labels.length > CHECKLIST_MAX_ITEMS) return `A checklist can have up to ${CHECKLIST_MAX_ITEMS} items.`;
  const current = (await getChecklists(tx))[input.kind];
  const used = new Set<string>();
  const items = labels.map((label) => {
    const same = current.find((c) => c.label.toLowerCase() === label.toLowerCase() && !used.has(c.id));
    let id = same?.id ?? `${slug(label)}_${randomBytes(3).toString("hex")}`;
    while (used.has(id)) id = `${slug(label)}_${randomBytes(3).toString("hex")}`;
    used.add(id);
    return { id, label };
  });
  await tx.query(
    `INSERT INTO company_checklists (kind, items, updated_by) VALUES ($1, $2, $3)
     ON CONFLICT (tenant_id, division, kind) DO UPDATE SET items = $2, updated_by = $3, updated_at = now()`,
    [input.kind, JSON.stringify(items), input.actorUserId],
  );
  await tx.query(
    "INSERT INTO audit_log (actor_user_id, action, entity, entity_id, data) VALUES ($1, 'settings.checklist', 'settings', $2, $3)",
    [input.actorUserId, input.kind, JSON.stringify({ items: items.length })],
  );
  return null;
}

export type JobChecklistLine = ChecklistItem & {
  done: boolean;
  doneAt: Date | null;
  doneBy: string | null;
  /** Ticked on this job, but no longer on the company's list. Kept as history. */
  retired: boolean;
};

/** One job's checklist: the company's items in order with who ticked them, plus old ticks kept as history. */
export async function jobChecklist(tx: TenantTx, jobId: string, kind: ChecklistKind): Promise<JobChecklistLine[]> {
  const items = (await getChecklists(tx))[kind];
  const ticks = await tx.query<{ step: string; label: string | null; done_at: Date; name: string | null }>(
    `SELECT s.step, s.label, s.done_at, u.name FROM job_steps s LEFT JOIN users u ON u.id = s.done_by
      WHERE s.job_id = $1 AND s.kind = $2`,
    [jobId, kind],
  );
  const lines: JobChecklistLine[] = items.map((i) => {
    const t = ticks.find((x) => x.step === i.id);
    return { ...i, done: !!t, doneAt: t?.done_at ?? null, doneBy: t?.name ?? null, retired: false };
  });
  for (const t of ticks)
    if (!items.some((i) => i.id === t.step))
      lines.push({
        id: t.step,
        label: t.label ?? t.step,
        done: true,
        doneAt: t.done_at,
        doneBy: t.name,
        retired: true,
      });
  return lines;
}

/** Ticks or unticks one item. Only items on the company's current list can be ticked. */
export async function tickChecklist(
  tx: TenantTx,
  input: { jobId: string; kind: ChecklistKind; itemId: string; done: boolean; userId: string },
): Promise<string | null> {
  if (!isKind(input.kind)) return "Pick a checklist.";
  const job = await tx.one<{ stage: string }>("SELECT stage FROM jobs WHERE id = $1 FOR UPDATE", [input.jobId]);
  if (job === null) return "That job wasn't found.";
  if (["closed", "lost"].includes(job.stage)) return "This job is closed, so its checklists can't change.";
  const item = (await getChecklists(tx))[input.kind].find((i) => i.id === input.itemId);
  if (input.done) {
    if (!item) return "That item isn't on the checklist anymore. Refresh the page.";
    await tx.query(
      `INSERT INTO job_steps (job_id, kind, step, label, done_by) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (tenant_id, job_id, kind, step) DO NOTHING`,
      [input.jobId, input.kind, item.id, item.label, input.userId],
    );
  } else {
    await tx.query("DELETE FROM job_steps WHERE job_id = $1 AND kind = $2 AND step = $3", [
      input.jobId,
      input.kind,
      input.itemId,
    ]);
  }
  await tx.query(
    "INSERT INTO audit_log (actor_user_id, action, entity, entity_id, data) VALUES ($1, 'job.checklist', 'job', $2, $3)",
    [
      input.userId,
      input.jobId,
      JSON.stringify({ kind: input.kind, item: input.itemId, label: item?.label, done: input.done }),
    ],
  );
  return null;
}

/** For the Complete check: how many of the company's install items are ticked on this job. */
export async function installProgress(tx: TenantTx, jobId: string): Promise<{ done: number; total: number }> {
  const items = (await getChecklists(tx)).install;
  const ticks = await tx.query<{ step: string }>("SELECT step FROM job_steps WHERE job_id = $1 AND kind = 'install'", [
    jobId,
  ]);
  return { done: items.filter((i) => ticks.some((t) => t.step === i.id)).length, total: items.length };
}
