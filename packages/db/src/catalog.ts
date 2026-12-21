import type { TenantTx } from "./tenant-db.js";

export type CatalogItem = { itemNumber: string; description: string; unitCents: number; uom: string; note: string };

export type PriceListParse = {
  items: CatalogItem[];
  /** Item numbers listed without a price: reported, never imported as $0. */
  unpriced: string[];
  errors: { line: number; message: string }[];
};

/** "$1,234.50" to 123450. Exact (no floating point). Null when it isn't a price with at most 2 decimals. */
export function parseCents(text: string): number | null {
  const cleaned = text.trim().replace(/^\$/, "").replace(/,/g, "");
  const match = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(cleaned);
  if (match === null) return null;
  const dollars = Number(match[1]);
  const cents = Number((match[2] ?? "").padEnd(2, "0"));
  return dollars * 100 + cents;
}

/** Splits CSV text into rows, handling quoted fields with commas, newlines and "" escapes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const input = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (quoted) {
      if (ch === '"' && input[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') {
        quoted = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && input[i + 1] === "\n") i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((cell) => cell.trim() !== ""));
}

const REQUIRED = ["item_number", "description", "unit_price", "uom"] as const;

/** Reads a supplier price list CSV with columns item_number, description, unit_price, uom (note optional). */
export function parsePriceListCsv(text: string): PriceListParse {
  const rows = parseCsv(text);
  const header = (rows[0] ?? []).map((h) => h.trim().toLowerCase());
  const missing = REQUIRED.filter((name) => !header.includes(name));
  if (missing.length > 0) {
    return { items: [], unpriced: [], errors: [{ line: 1, message: `Missing columns: ${missing.join(", ")}.` }] };
  }
  const col = (name: string) => header.indexOf(name);
  const items: CatalogItem[] = [];
  const unpriced: string[] = [];
  const errors: { line: number; message: string }[] = [];
  const seen = new Set<string>();
  rows.slice(1).forEach((cells, index) => {
    const line = index + 2;
    const get = (name: string) => (col(name) >= 0 ? (cells[col(name)] ?? "").trim() : "");
    const itemNumber = get("item_number");
    if (itemNumber === "") {
      errors.push({ line, message: "No item number." });
      return;
    }
    if (seen.has(itemNumber)) {
      errors.push({ line, message: `Item ${itemNumber} is listed twice.` });
      return;
    }
    seen.add(itemNumber);
    const rawPrice = get("unit_price");
    if (rawPrice === "") {
      unpriced.push(itemNumber);
      return;
    }
    const unitCents = parseCents(rawPrice);
    if (unitCents === null) {
      errors.push({ line, message: `Item ${itemNumber}: "${rawPrice}" isn't a price.` });
      return;
    }
    items.push({
      itemNumber,
      description: get("description"),
      unitCents,
      uom: get("uom").toUpperCase(),
      note: get("note"),
    });
  });
  return { items, unpriced, errors };
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Saves a new price list version for a supplier. Refuses a file with errors, so a
 * half-broken list never prices a job. Unpriced items are left out and reported.
 */
export async function importPriceList(
  tx: TenantTx,
  input: {
    supplierId: string;
    name: string;
    effectiveFrom: string;
    effectiveTo: string;
    csv: string;
    isSample?: boolean;
    actorUserId?: string;
  },
): Promise<{ priceListId: string; imported: number; unpriced: string[] }> {
  if (!ISO_DATE.test(input.effectiveFrom) || !ISO_DATE.test(input.effectiveTo)) {
    throw new Error("Dates must look like 2027-01-01.");
  }
  if (input.effectiveTo < input.effectiveFrom) throw new Error("The end date is before the start date.");
  const parsed = parsePriceListCsv(input.csv);
  if (parsed.errors.length > 0) {
    const first = parsed.errors[0];
    throw new Error(`Fix the price list first. Line ${first?.line}: ${first?.message}`);
  }
  if (parsed.items.length === 0) throw new Error("The price list has no priced items.");

  const list = await tx.one<{ id: string }>(
    `INSERT INTO price_lists (supplier_id, name, effective_from, effective_to, is_sample)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [input.supplierId, input.name.trim(), input.effectiveFrom, input.effectiveTo, input.isSample ?? false],
  );
  if (list === null) throw new Error("Price list insert returned nothing.");

  // Insert in batches with one parameterised statement each.
  const BATCH = 200;
  for (let start = 0; start < parsed.items.length; start += BATCH) {
    const chunk = parsed.items.slice(start, start + BATCH);
    const values: unknown[] = [];
    const tuples = chunk.map((item, i) => {
      values.push(list.id, item.itemNumber, item.description, item.unitCents, item.uom, item.note);
      const o = i * 6;
      return `($${o + 1}, $${o + 2}, $${o + 3}, $${o + 4}, $${o + 5}, $${o + 6})`;
    });
    await tx.query(
      `INSERT INTO price_list_items (price_list_id, item_number, description, unit_cents, uom, note)
       VALUES ${tuples.join(", ")}`,
      values,
    );
  }
  await tx.query(
    `INSERT INTO audit_log (actor_user_id, action, entity, entity_id, data)
     VALUES ($1, 'price_list.imported', 'price_list', $2, $3)`,
    [
      input.actorUserId ?? null,
      list.id,
      JSON.stringify({ items: parsed.items.length, unpriced: parsed.unpriced.length, from: input.effectiveFrom }),
    ],
  );
  return { priceListId: list.id, imported: parsed.items.length, unpriced: parsed.unpriced };
}

/**
 * The supplier's price list in force on a date. When versions overlap (a renewal
 * loaded early), the one that started most recently wins.
 */
export async function activePriceList(
  tx: TenantTx,
  supplierId: string,
  onDate: string,
): Promise<{ priceListId: string; name: string; effectiveTo: string; items: CatalogItem[] } | null> {
  const list = await tx.one<{ id: string; name: string; effective_to: string }>(
    `SELECT id, name, to_char(effective_to, 'YYYY-MM-DD') AS effective_to FROM price_lists
      WHERE supplier_id = $1 AND effective_from <= $2::date AND effective_to >= $2::date
      ORDER BY effective_from DESC, created_at DESC LIMIT 1`,
    [supplierId, onDate],
  );
  if (list === null) return null;
  const rows = await tx.query<{
    item_number: string;
    description: string;
    unit_cents: number;
    uom: string;
    note: string;
  }>(
    `SELECT item_number, description, unit_cents, uom, note FROM price_list_items
      WHERE price_list_id = $1 ORDER BY item_number`,
    [list.id],
  );
  return {
    priceListId: list.id,
    name: list.name,
    effectiveTo: list.effective_to,
    items: rows.map((r) => ({
      itemNumber: r.item_number,
      description: r.description,
      unitCents: r.unit_cents,
      uom: r.uom,
      note: r.note,
    })),
  };
}

/** Price lists ending within the next N days with no later version loaded, for renewal reminders. */
export async function expiringPriceLists(
  tx: TenantTx,
  today: string,
  withinDays: number,
): Promise<{ priceListId: string; supplierId: string; name: string; effectiveTo: string }[]> {
  const rows = await tx.query<{ id: string; supplier_id: string; name: string; effective_to: string }>(
    `SELECT p.id, p.supplier_id, p.name, to_char(p.effective_to, 'YYYY-MM-DD') AS effective_to
       FROM price_lists p
      WHERE p.effective_to BETWEEN $1::date AND $1::date + $2::int
        AND NOT EXISTS (
          SELECT 1 FROM price_lists later
           WHERE later.supplier_id = p.supplier_id AND later.effective_to > p.effective_to
        )
      ORDER BY p.effective_to`,
    [today, withinDays],
  );
  return rows.map((r) => ({ priceListId: r.id, supplierId: r.supplier_id, name: r.name, effectiveTo: r.effective_to }));
}

export type SendRule = "auto" | "approve";
export type SendRules = {
  homeowner_install_dates: SendRule;
  supplier_po: SendRule;
  supplier_rep_notice: SendRule;
  homeowner_invoice: SendRule;
  carrier_completion: SendRule;
};

export async function getSendRules(tx: TenantTx): Promise<SendRules> {
  const row = await tx.one<{ send_rules: Partial<SendRules> }>("SELECT send_rules FROM tenant_settings");
  if (row === null) throw new Error("Tenant settings are missing.");
  return {
    homeowner_install_dates: "auto",
    supplier_po: "auto",
    supplier_rep_notice: "auto",
    homeowner_invoice: "auto",
    carrier_completion: "auto",
    ...row.send_rules,
  };
}

export async function setSendRule(tx: TenantTx, key: keyof SendRules, rule: SendRule, actorUserId?: string) {
  if (
    ![
      "homeowner_install_dates",
      "supplier_po",
      "supplier_rep_notice",
      "homeowner_invoice",
      "carrier_completion",
    ].includes(key)
  ) {
    throw new Error("Unknown message type.");
  }
  if (rule !== "auto" && rule !== "approve") throw new Error("Choose automatic or approve first.");
  await tx.query(
    "UPDATE tenant_settings SET send_rules = jsonb_set(send_rules, $1, to_jsonb($2::text)), updated_at = now()",
    [`{${key}}`, rule],
  );
  await tx.query(
    `INSERT INTO audit_log (actor_user_id, action, entity, entity_id, data)
     VALUES ($1, 'settings.send_rule', 'tenant_settings', NULL, $2)`,
    [actorUserId ?? null, JSON.stringify({ key, rule })],
  );
}
