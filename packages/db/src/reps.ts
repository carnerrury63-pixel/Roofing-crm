import { getSendRules } from "./catalog.js";
import { normalizeUsPhone } from "./crew.js";
import type { TenantTx } from "./tenant-db.js";

export type SupplierRep = {
  id: string;
  supplierId: string;
  supplierName: string;
  name: string;
  branch: string;
  email: string | null;
  phone: string | null;
};

export async function listReps(tx: TenantTx): Promise<SupplierRep[]> {
  const rows = await tx.query<{
    id: string;
    supplier_id: string;
    supplier_name: string;
    name: string;
    branch: string;
    email: string | null;
    phone: string | null;
  }>(
    `SELECT r.id, r.supplier_id, s.name AS supplier_name, r.name, r.branch, r.email, r.phone
       FROM supplier_reps r JOIN suppliers s ON s.id = r.supplier_id WHERE r.active ORDER BY s.name, r.name`,
  );
  return rows.map((r) => ({
    id: r.id,
    supplierId: r.supplier_id,
    supplierName: r.supplier_name,
    name: r.name,
    branch: r.branch,
    email: r.email,
    phone: r.phone,
  }));
}

export type RepInput = { supplierId: string; name: string; branch: string; email: string; phone: string };

export type RepResult = { ok: true; id: string } | { ok: false; errors: Partial<Record<keyof RepInput, string>> };

/** Adds the person at a supplier who gets new orders. Needs an email (for POs) or a mobile (for texts). */
export async function addRep(tx: TenantTx, input: RepInput): Promise<RepResult> {
  const errors: Partial<Record<keyof RepInput, string>> = {};
  const name = input.name.trim().slice(0, 80);
  const branch = input.branch.trim().slice(0, 80);
  const email = input.email.trim().toLowerCase().slice(0, 320);
  const phoneRaw = input.phone.trim();
  const phone = phoneRaw ? normalizeUsPhone(phoneRaw) : null;
  if (!name) errors.name = "Add the rep's name.";
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) errors.email = "That email doesn't look right.";
  if (phoneRaw && phone === null) errors.phone = "Use a 10-digit US mobile number.";
  if (!email && !phoneRaw) errors.email = "Add an email for POs, a mobile for texts, or both.";
  const supplier = await tx.one("SELECT 1 FROM suppliers WHERE id = $1 AND active", [input.supplierId]);
  if (supplier === null) errors.supplierId = "Pick the supplier.";
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  const row = await tx.one<{ id: string }>(
    `INSERT INTO supplier_reps (supplier_id, market_id, name, branch, email, phone)
     VALUES ($1, NULL, $2, $3, $4, $5) RETURNING id`,
    [input.supplierId, name, branch, email || null, phone],
  );
  if (row === null) throw new Error("Rep insert returned nothing.");
  await refreshSupplierMessages(tx);
  return { ok: true, id: row.id };
}

export async function removeRep(tx: TenantTx, id: string): Promise<void> {
  await tx.query("UPDATE supplier_reps SET active = false WHERE id = $1", [id]);
}

/**
 * Supplier messages that were waiting for a rep's contact pick it up once a rep is added.
 * Texts stay waiting until texting is approved; emails move on to their send rule.
 */
export async function refreshSupplierMessages(tx: TenantTx): Promise<number> {
  const rules = await getSendRules(tx);
  const waiting = await tx.query<{
    id: string;
    kind: "supplier_po" | "supplier_rep_notice";
    supplier_id: string | null;
  }>(
    `SELECT o.id, o.kind, po.supplier_id FROM outbox o LEFT JOIN purchase_orders po ON po.id = o.purchase_order_id
      WHERE o.status = 'needs_setup' AND o.kind IN ('supplier_po', 'supplier_rep_notice')`,
  );
  let changed = 0;
  for (const m of waiting) {
    if (!m.supplier_id) continue;
    const rep = await tx.one<{ name: string; email: string | null; phone: string | null }>(
      "SELECT name, email, phone FROM supplier_reps WHERE supplier_id = $1 AND active ORDER BY name LIMIT 1",
      [m.supplier_id],
    );
    if (rep === null) continue;
    if (m.kind === "supplier_po" && rep.email) {
      const [status, reason] =
        rules.supplier_po === "approve"
          ? ["waiting_approval", ""]
          : ["ready", "Goes out once email or texting is connected."];
      await tx.query("UPDATE outbox SET to_name = $5, to_address = $2, status = $3, reason = $4 WHERE id = $1", [
        m.id,
        rep.email,
        status,
        reason,
        rep.name,
      ]);
      changed++;
    } else if (m.kind === "supplier_rep_notice" && rep.phone) {
      await tx.query(
        "UPDATE outbox SET to_name = $3, to_address = $2, reason = 'Texting isn''t approved yet.' WHERE id = $1",
        [m.id, rep.phone, rep.name],
      );
      changed++;
    }
  }
  return changed;
}
