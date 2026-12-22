import type { MaterialLine, MaterialRole } from "@reroof/pricing";
import { getSendRules } from "./catalog.js";
import { money, statusFor } from "./sale.js";
import type { TenantTx } from "./tenant-db.js";

/** A PO can change until the job is closed out. */
const LOCKED_STAGES = new Set(["closed", "lost"]);
const MAX_LINES = 80;

export type PoLineInput = {
  /** Kept from the original line; new lines get "extra". */
  role?: string;
  itemNumber: string;
  description: string;
  quantity: string;
  uom: string;
  /** Dollars, as typed. */
  unitPrice: string;
};

type OpenPo = {
  id: string;
  job_id: string;
  po_number: number;
  revision: number;
  status: string;
  supplier_id: string;
  quote_id: string;
  option_key: string;
  lines: MaterialLine[];
  total_cents: number;
  stage: string;
  job_number: number | null;
  city: string;
  street: string;
  state: string;
  zip: string;
  company_name: string;
  supplier_name: string;
};

async function lockOpen(tx: TenantTx, jobId: string, poId: string): Promise<OpenPo | string> {
  if (!/^[0-9a-f-]{36}$/i.test(poId)) return "That purchase order wasn't found.";
  // Lock the job first, the same order every other money change uses.
  await tx.query("SELECT 1 FROM jobs WHERE id = $1 FOR UPDATE", [jobId]);
  const po = await tx.one<OpenPo>(
    `SELECT p.id, p.job_id, p.po_number, p.revision, p.status, p.supplier_id, p.quote_id, p.option_key, p.lines,
            p.total_cents, j.stage, j.job_number, pr.city, pr.street, pr.state, pr.zip, t.company_name,
            s.name AS supplier_name
       FROM purchase_orders p JOIN jobs j ON j.id = p.job_id JOIN properties pr ON pr.id = j.property_id
       JOIN suppliers s ON s.id = p.supplier_id CROSS JOIN tenant_settings t
      WHERE p.id = $1 AND p.job_id = $2 FOR UPDATE OF p`,
    [poId, jobId],
  );
  if (po === null) return "That purchase order wasn't found.";
  if (po.status !== "open") return "That purchase order was already replaced or cancelled. Refresh the page.";
  if (LOCKED_STAGES.has(po.stage)) return "This job is closed, so its purchase order can't change.";
  return po;
}

/** Cleans what was typed into PO lines. Returns problems in plain words, or the lines. */
export function parsePoLines(input: PoLineInput[]): { lines: MaterialLine[]; problems: string[] } {
  const problems: string[] = [];
  const lines: MaterialLine[] = [];
  input.forEach((l, i) => {
    const n = i + 1;
    const description = l.description.trim().slice(0, 120);
    const qtyText = l.quantity.trim();
    if (qtyText === "" || qtyText === "0") return; // a blank or zero quantity removes the line
    const quantity = Number(qtyText);
    if (
      !Number.isFinite(quantity) ||
      quantity <= 0 ||
      quantity > 100_000 ||
      Math.round(quantity * 100) !== quantity * 100
    )
      return problems.push(`Line ${n}: quantity should be a number like 12 or 2.5.`);
    if (description === "") return problems.push(`Line ${n}: add a description.`);
    const priceText = l.unitPrice.replace(/[$,\s]/g, "");
    const unit = priceText === "" ? NaN : Number(priceText);
    if (!Number.isFinite(unit) || unit < 0 || unit > 100_000 || !/^\d+(\.\d{1,2})?$/.test(priceText))
      return problems.push(`Line ${n}: unit price should be dollars, like 38.50.`);
    const unitCents = Math.round(unit * 100);
    lines.push({
      role: (l.role && l.role.length <= 20 ? l.role : "extra") as MaterialRole,
      itemNumber: l.itemNumber.trim().slice(0, 30),
      description,
      quantity,
      uom: (l.uom.trim() || "EA").slice(0, 10).toUpperCase(),
      unitCents,
      extendedCents: Math.round(quantity * unitCents),
    });
  });
  if (lines.length === 0 && problems.length === 0)
    problems.push("A purchase order needs at least one line. To stop the order, cancel it instead.");
  if (lines.length > MAX_LINES) problems.push(`A purchase order can have up to ${MAX_LINES} lines.`);
  return { lines, problems };
}

const sameLines = (a: MaterialLine[], b: MaterialLine[]) =>
  a.length === b.length &&
  a.every(
    (x, i) =>
      x.itemNumber === b[i]?.itemNumber &&
      x.description === b[i]?.description &&
      x.quantity === b[i]?.quantity &&
      x.uom === b[i]?.uom &&
      x.unitCents === b[i]?.unitCents,
  );

/** What changed, in the words a supplier reads. */
export function poChanges(before: MaterialLine[], after: MaterialLine[]): string[] {
  const key = (l: MaterialLine) => `${l.itemNumber}|${l.description}`;
  const old = new Map(before.map((l) => [key(l), l]));
  const out: string[] = [];
  for (const l of after) {
    const was = old.get(key(l));
    old.delete(key(l));
    if (!was) out.push(`ADD  ${l.itemNumber}  ${l.description}  ${l.quantity} ${l.uom}`);
    else if (was.quantity !== l.quantity || was.uom !== l.uom)
      out.push(`CHANGE  ${l.itemNumber}  ${l.description}  ${was.quantity} → ${l.quantity} ${l.uom}`);
    else if (was.unitCents !== l.unitCents)
      out.push(`PRICE  ${l.itemNumber}  ${l.description}  ${money(was.unitCents)} → ${money(l.unitCents)}`);
  }
  for (const l of old.values()) out.push(`REMOVE  ${l.itemNumber}  ${l.description}  ${l.quantity} ${l.uom}`);
  return out;
}

async function queueSupplier(tx: TenantTx, po: OpenPo, newPoId: string, subject: string, body: string) {
  const rules = await getSendRules(tx);
  const rep = await tx.one<{ name: string; email: string | null }>(
    "SELECT name, email FROM supplier_reps WHERE supplier_id = $1 AND active ORDER BY name LIMIT 1",
    [po.supplier_id],
  );
  // Any earlier PO email for this order that hasn't gone out yet is replaced by this one.
  await tx.query(
    `UPDATE outbox SET status = 'cancelled', reason = 'Replaced by a newer version of the PO.'
      WHERE job_id = $1 AND kind = 'supplier_po' AND status IN ('ready', 'waiting_approval', 'needs_setup')
        AND purchase_order_id IN (SELECT id FROM purchase_orders WHERE po_number = $2)`,
    [po.job_id, po.po_number],
  );
  const status = statusFor(rules.supplier_po, rep?.email ? null : "Add your supplier rep's email to send POs.");
  await tx.query(
    `INSERT INTO outbox (job_id, kind, channel, to_name, to_address, subject, body, status, reason, purchase_order_id)
     VALUES ($1, 'supplier_po', 'email', $2, $3, $4, $5, $6, $7, $8)`,
    [
      po.job_id,
      rep?.name ?? po.supplier_name,
      rep?.email ?? null,
      subject,
      body,
      status.status,
      status.reason,
      newPoId,
    ],
  );
}

/**
 * Replaces the open PO with a new revision. The old one is kept as it was, marked replaced,
 * and the supplier gets the revised PO with the changes listed at the top.
 */
export async function revisePurchaseOrder(
  tx: TenantTx,
  input: { jobId: string; poId: string; lines: PoLineInput[]; note?: string; actorUserId: string },
): Promise<{ ok: true; poId: string; revision: number } | { ok: false; problems: string[] }> {
  const po = await lockOpen(tx, input.jobId, input.poId);
  if (typeof po === "string") return { ok: false, problems: [po] };
  if (po.revision >= 99)
    return { ok: false, problems: ["This PO has been revised too many times. Cancel it and start over."] };
  const { lines, problems } = parsePoLines(input.lines);
  if (problems.length > 0) return { ok: false, problems };
  if (sameLines(po.lines, lines)) return { ok: false, problems: ["Nothing changed on the PO."] };
  const note = (input.note ?? "").trim().slice(0, 500);
  const total = lines.reduce((s, l) => s + l.extendedCents, 0);
  const revision = po.revision + 1;
  // Close the old revision first: only one revision of a PO may be open.
  await tx.query("UPDATE purchase_orders SET status = 'replaced', closed_at = now(), closed_by = $2 WHERE id = $1", [
    po.id,
    input.actorUserId,
  ]);
  const made = await tx.one<{ id: string }>(
    `INSERT INTO purchase_orders (job_id, supplier_id, quote_id, po_number, revision, option_key, lines, total_cents, note, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
    [
      po.job_id,
      po.supplier_id,
      po.quote_id,
      po.po_number,
      revision,
      po.option_key,
      JSON.stringify(lines),
      total,
      note,
      input.actorUserId,
    ],
  );
  if (made === null) throw new Error("PO revision insert returned nothing.");
  await tx.query("UPDATE purchase_orders SET replaced_by = $2 WHERE id = $1", [po.id, made.id]);
  const changes = poChanges(po.lines, lines);
  const address = `${po.street}, ${po.city}, ${po.state} ${po.zip}`;
  const body = [
    `REVISED purchase order ${po.po_number} (revision ${revision}) from ${po.company_name}`,
    `This replaces every earlier version of PO ${po.po_number}.`,
    `Job ${po.job_number ?? ""}, deliver to: ${address}`,
    "",
    "Changes:",
    ...changes,
    ...(note ? ["", `Note: ${note}`] : []),
    "",
    "Full order:",
    ...lines.map(
      (l) =>
        `${l.itemNumber}  ${l.description}  ${l.quantity} ${l.uom}  @ ${money(l.unitCents)} = ${money(l.extendedCents)}`,
    ),
    "",
    `Material total before tax: ${money(total)} (was ${money(po.total_cents)})`,
  ].join("\n");
  await queueSupplier(
    tx,
    po,
    made.id,
    `REVISED PO ${po.po_number}-R${revision} · Job ${po.job_number ?? ""} · ${po.city}`,
    body,
  );
  await tx.query(
    "INSERT INTO audit_log (actor_user_id, action, entity, entity_id, data) VALUES ($1, 'po.revised', 'job', $2, $3)",
    [
      input.actorUserId,
      po.job_id,
      JSON.stringify({ poNumber: po.po_number, revision, from: po.total_cents, to: total, changes }),
    ],
  );
  return { ok: true, poId: made.id, revision };
}

/** Cancels the open PO and tells the supplier. The PO stays on the job as a record. */
export async function cancelPurchaseOrder(
  tx: TenantTx,
  input: { jobId: string; poId: string; reason: string; actorUserId: string },
): Promise<{ ok: true } | { ok: false; problems: string[] }> {
  const reason = input.reason.trim().slice(0, 300);
  if (reason.length < 5) return { ok: false, problems: ["Say why the order is cancelled (a few words)."] };
  const po = await lockOpen(tx, input.jobId, input.poId);
  if (typeof po === "string") return { ok: false, problems: [po] };
  await tx.query(
    "UPDATE purchase_orders SET status = 'cancelled', cancel_reason = $2, closed_at = now(), closed_by = $3 WHERE id = $1",
    [po.id, reason, input.actorUserId],
  );
  const name = po.revision > 0 ? `${po.po_number}-R${po.revision}` : String(po.po_number);
  await queueSupplier(
    tx,
    po,
    po.id,
    `CANCEL PO ${name} · Job ${po.job_number ?? ""} · ${po.city}`,
    [
      `Please CANCEL purchase order ${name} from ${po.company_name}.`,
      `Job ${po.job_number ?? ""}, ${po.street}, ${po.city}, ${po.state} ${po.zip}`,
      `Reason: ${reason}`,
      "",
      "If anything has already shipped, reply so we can arrange a return.",
    ].join("\n"),
  );
  await tx.query(
    "INSERT INTO audit_log (actor_user_id, action, entity, entity_id, data) VALUES ($1, 'po.cancelled', 'job', $2, $3)",
    [input.actorUserId, po.job_id, JSON.stringify({ poNumber: po.po_number, revision: po.revision, reason })],
  );
  return { ok: true };
}

export type PrintablePo = {
  id: string;
  jobId: string;
  name: string;
  status: "open" | "replaced" | "cancelled";
  cancelReason: string | null;
  note: string;
  createdAt: Date;
  jobNumber: number | null;
  deliverTo: string;
  supplierName: string;
  supplierRep: string | null;
  lines: MaterialLine[];
  totalCents: number;
  orderedBy: string | null;
};

/** One PO, with what the supplier needs to fill it. Never the homeowner's contact details. */
export async function purchaseOrderForPrint(tx: TenantTx, poId: string): Promise<PrintablePo | null> {
  if (!/^[0-9a-f-]{36}$/i.test(poId)) return null;
  const r = await tx.one<{
    id: string;
    job_id: string;
    po_number: number;
    revision: number;
    status: PrintablePo["status"];
    cancel_reason: string | null;
    note: string;
    created_at: Date;
    job_number: number | null;
    street: string;
    city: string;
    state: string;
    zip: string;
    supplier_name: string;
    rep: string | null;
    lines: MaterialLine[];
    total_cents: number;
    ordered_by: string | null;
  }>(
    `SELECT p.id, p.job_id, p.po_number, p.revision, p.status, p.cancel_reason, p.note, p.created_at, j.job_number,
            pr.street, pr.city, pr.state, pr.zip, s.name AS supplier_name,
            (SELECT r.name FROM supplier_reps r WHERE r.supplier_id = p.supplier_id AND r.active ORDER BY r.name LIMIT 1) AS rep,
            p.lines, p.total_cents, u.name AS ordered_by
       FROM purchase_orders p JOIN jobs j ON j.id = p.job_id JOIN properties pr ON pr.id = j.property_id
       JOIN suppliers s ON s.id = p.supplier_id LEFT JOIN users u ON u.id = p.created_by
      WHERE p.id = $1`,
    [poId],
  );
  if (r === null) return null;
  return {
    id: r.id,
    jobId: r.job_id,
    name: r.revision > 0 ? `${r.po_number}-R${r.revision}` : String(r.po_number),
    status: r.status,
    cancelReason: r.cancel_reason,
    note: r.note,
    createdAt: r.created_at,
    jobNumber: r.job_number,
    deliverTo: `${r.street}, ${r.city}, ${r.state} ${r.zip}`,
    supplierName: r.supplier_name,
    supplierRep: r.rep,
    lines: r.lines,
    totalCents: r.total_cents,
    orderedBy: r.ordered_by,
  };
}
