import { checkPrice, type MaterialLine, type MaterialRole, type OptionQuote } from "@reroof/pricing";
import { quoteGoodThrough } from "@reroof/workflow";
import { getSendRules, type SendRules } from "./catalog.js";
import { dayLabel, offerInstallDates } from "./calendar.js";
import { freezeCommission } from "./commission-plan.js";
import { getApprovalRules } from "./approval-rules.js";
import { latestQuote } from "./quotes.js";
import type { TenantTx } from "./tenant-db.js";

/** Roles whose color the homeowner picks. Same price across colors, so the quote doesn't change. */
export const COLOR_ROLES = ["field", "hipRidge", "dripEdge"] as const satisfies readonly MaterialRole[];
export type ColorRole = (typeof COLOR_ROLES)[number];
export const COLOR_ROLE_LABELS: Record<ColorRole, string> = {
  field: "Shingle color",
  hipRidge: "Hip & ridge color",
  dripEdge: "Drip edge color",
};

export type ColorChoice = { role: ColorRole; quoted: string; choices: { itemNumber: string; description: string }[] };

/**
 * The colors on offer for each option: price-list items in the same family as the quoted
 * item (same item number apart from the last two characters, same price and unit).
 * Item numbers end in a two-letter color code, so the same code is the default match.
 */
export async function colorChoices(tx: TenantTx, jobId: string): Promise<Record<string, ColorChoice[]>> {
  const quote = await latestQuote(tx, jobId);
  if (quote === null) return {};
  const priceList = await tx.one<{ price_list_id: string }>("SELECT price_list_id FROM quotes WHERE id = $1", [
    quote.id,
  ]);
  if (priceList === null) return {};
  const out: Record<string, ColorChoice[]> = {};
  for (const option of quote.options) {
    const list: ColorChoice[] = [];
    for (const role of COLOR_ROLES) {
      const line = option.materialLines.find((l) => l.role === role);
      if (!line || line.itemNumber.length < 5) continue;
      const rows = await tx.query<{ item_number: string; description: string }>(
        `SELECT item_number, description FROM price_list_items
          WHERE price_list_id = $1 AND left(item_number, length($2) - 2) = left($2, length($2) - 2)
            AND length(item_number) = length($2) AND unit_cents = $3 AND uom = $4
          ORDER BY description`,
        [priceList.price_list_id, line.itemNumber, line.unitCents, line.uom],
      );
      if (rows.length > 1) {
        list.push({
          role,
          quoted: line.itemNumber,
          choices: rows.map((r) => ({ itemNumber: r.item_number, description: r.description })),
        });
      }
    }
    out[option.key] = list;
  }
  return out;
}

export type Selection = {
  optionKey: string;
  colors: Partial<Record<ColorRole, string>>;
  signedOn: string | null;
};

export type SelectionResult = { ok: true } | { ok: false; problems: string[] };

/** Saves what the homeowner chose. The contract price becomes that option's quoted price. */
/** The price a job was sold at when it isn't the quoted price, with what follows from it. */
export type SoldTerms = {
  listPriceCents: number;
  priceCents: number;
  commissionCents: number;
  overrideCents: number;
  gpCents: number;
  marginRate: number;
  floorPriceCents: number;
  belowFloor: boolean;
  reason: string;
  approvedBy: string | null;
};

export type PriceChange = {
  /** Whole cents; undefined or the quoted price means "sell at the quoted price". */
  priceCents?: number;
  reason: string;
  /** Roles the company lets approve a price under the profit floor. */
  mayGoBelowFloor: boolean;
  /** How far everyone else may discount (the company's rule; default: down to the floor). */
  repDiscount?: { mode: "none" | "percent" | "floor"; maxPct: number };
};

export async function saveSelection(
  tx: TenantTx,
  input: { jobId: string; selection: Selection; today: string; actorUserId?: string; price?: PriceChange },
): Promise<SelectionResult> {
  const quote = await latestQuote(tx, input.jobId);
  if (quote === null) return { ok: false, problems: ["Build the quote first."] };
  const option = quote.options.find((o) => o.key === input.selection.optionKey);
  if (!option) return { ok: false, problems: ["Pick one of the quoted options."] };
  // Prices hold for the company's quote period; after that the quote has to be rebuilt at today's prices.
  const goodThrough = quoteGoodThrough(quote.madeOn, (await getApprovalRules(tx)).quoteValidDays);
  if (goodThrough !== null && input.today > goodThrough)
    return {
      ok: false,
      problems: [`This quote expired after ${goodThrough}. Rebuild the quote so the prices are current.`],
    };
  const offered = (await colorChoices(tx, input.jobId))[option.key] ?? [];
  const problems: string[] = [];
  const colors: Partial<Record<ColorRole, string>> = {};
  for (const c of offered) {
    const picked = input.selection.colors[c.role];
    if (!picked) continue;
    if (!c.choices.some((x) => x.itemNumber === picked))
      problems.push(`That ${COLOR_ROLE_LABELS[c.role].toLowerCase()} isn't on the price list.`);
    else colors[c.role] = picked;
  }
  // Hip & ridge left blank matches the shingle: same two-letter color code at the end, if the line has it.
  const fieldPick = colors.field;
  const ridge = offered.find((c) => c.role === "hipRidge");
  if (!colors.hipRidge && fieldPick && ridge) {
    const match = ridge.choices.find((x) => x.itemNumber.slice(-2) === fieldPick.slice(-2));
    if (match) colors.hipRidge = match.itemNumber;
  }
  // A product with only one color needs no pick; its item is the color.
  if (!offered.some((c) => c.role === "field")) {
    const field = option.materialLines.find((l) => l.role === "field");
    if (field) colors.field = field.itemNumber;
  }
  if (!colors.field && !input.selection.colors.field) problems.push("Pick the shingle color first.");
  const signedOn = input.selection.signedOn;
  if (signedOn !== null && (!/^\d{4}-\d{2}-\d{2}$/.test(signedOn) || signedOn > input.today)) {
    problems.push("The signed date can't be in the future.");
  }
  // A selling price other than the quote: commission and profit follow it; under the floor needs a manager.
  let terms: SoldTerms | null = null;
  const asked = input.price?.priceCents;
  if (asked !== undefined && asked !== option.priceCents) {
    if (!Number.isInteger(asked) || asked <= 0 || asked > option.priceCents * 3) {
      problems.push("Enter a selling price between $1 and three times the quoted price.");
    } else {
      const check = checkPrice(option, quote.settings, asked);
      const reason = (input.price?.reason ?? "").trim().replace(/\s+/g, " ").slice(0, 300);
      const rule = input.price?.repDiscount ?? { mode: "floor" as const, maxPct: 0 };
      const lowest =
        rule.mode === "percent" ? Math.ceil((option.priceCents * (100 - rule.maxPct)) / 100 / 100) * 100 : 0;
      if (!input.price?.mayGoBelowFloor && asked < option.priceCents && rule.mode === "none") {
        problems.push("Your company doesn't let your role discount. Ask an owner or manager.");
      } else if (!input.price?.mayGoBelowFloor && asked < lowest) {
        problems.push(
          `Your company lets your role take up to ${rule.maxPct}% off (lowest ${formatMoney(lowest)}). Ask an owner or manager for more.`,
        );
      } else if (check.belowFloor && !input.price?.mayGoBelowFloor) {
        problems.push(
          `${formatMoney(asked)} is under the ${Math.round(quote.settings.gpFloor * 100)}% profit floor (lowest is ${formatMoney(check.floorPriceCents)}). Someone your company allows has to approve it.`,
        );
      } else if (check.belowFloor && reason.length < 10) {
        problems.push("Write why this price is approved under the profit floor (at least 10 characters).");
      } else {
        terms = {
          listPriceCents: option.priceCents,
          priceCents: asked,
          commissionCents: check.commissionCents,
          overrideCents: check.overrideCents,
          gpCents: check.gpCents,
          marginRate: check.marginRate,
          floorPriceCents: check.floorPriceCents,
          belowFloor: check.belowFloor,
          reason,
          approvedBy: check.belowFloor ? (input.actorUserId ?? null) : null,
        };
      }
    }
  }
  if (problems.length > 0) return { ok: false, problems };
  await tx.query(
    `UPDATE jobs SET selected_option_key = $2, selections = $3, price_cents = $4, base_price_cents = $4,
            contract_signed_on = $5, sold_terms = $6, updated_at = now()
      WHERE id = $1`,
    [
      input.jobId,
      option.key,
      JSON.stringify(colors),
      terms?.priceCents ?? option.priceCents,
      signedOn,
      terms === null ? null : JSON.stringify(terms),
    ],
  );
  await tx.query(
    `INSERT INTO audit_log (actor_user_id, action, entity, entity_id, data) VALUES ($1, 'job.selection', 'job', $2, $3)`,
    [
      input.actorUserId ?? null,
      input.jobId,
      JSON.stringify({
        option: option.key,
        colors,
        signedOn,
        priceCents: terms?.priceCents ?? option.priceCents,
        terms,
      }),
    ],
  );
  return { ok: true };
}

/** The quoted lines with the homeowner's colors swapped in. Same prices, so totals hold. */
export function linesWithColors(
  option: OptionQuote,
  colors: Partial<Record<ColorRole, string>>,
  descriptions: Record<string, string>,
): MaterialLine[] {
  return option.materialLines.map((line) => {
    const picked = (colors as Partial<Record<MaterialRole, string>>)[line.role];
    if (!picked || picked === line.itemNumber) return line;
    return { ...line, itemNumber: picked, description: descriptions[picked] ?? line.description };
  });
}

export function money(cents: number): string {
  return (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
}

/** Status for a new outbox message, from the contractor's send switch and whether it can go at all. */
export function statusFor(rule: SendRules[keyof SendRules], missing: string | null) {
  if (missing) return { status: "needs_setup", reason: missing } as const;
  if (rule === "approve") return { status: "waiting_approval", reason: "" } as const;
  return { status: "ready", reason: "Goes out once email or texting is connected." } as const;
}

/**
 * Everything that happens when a job is sold: the supplier purchase order with the chosen
 * item numbers, and the outbox messages for the supplier, the supplier rep and the homeowner.
 * Runs in the same transaction as the stage change. Safe to call twice: an existing PO is kept.
 */
export async function afterSold(
  tx: TenantTx,
  input: { jobId: string; actorUserId?: string; today?: string; appUrl?: string },
): Promise<{ purchaseOrderId: string; poNumber: number }> {
  // The rep's commission is set by the company's plan at the moment of sale, and never changes after.
  await freezeCommission(tx, input.jobId);
  const existing = await tx.one<{ id: string; po_number: number }>(
    "SELECT id, po_number FROM purchase_orders WHERE job_id = $1 ORDER BY created_at LIMIT 1",
    [input.jobId],
  );
  if (existing !== null) return { purchaseOrderId: existing.id, poNumber: existing.po_number };

  const job = await tx.one<{
    job_number: number;
    selected_option_key: string;
    selections: Partial<Record<ColorRole, string>>;
    supplier_id: string | null;
    supplier_name: string | null;
    customer_name: string;
    customer_email: string | null;
    customer_phone: string | null;
    street: string;
    city: string;
    state: string;
    zip: string;
    company_name: string;
  }>(
    `SELECT j.job_number, j.selected_option_key, j.selections, j.supplier_id, s.name AS supplier_name,
            c.name AS customer_name, c.email AS customer_email, c.phone AS customer_phone,
            p.street, p.city, p.state, p.zip, t.company_name
       FROM jobs j JOIN customers c ON c.id = j.customer_id JOIN properties p ON p.id = j.property_id
       LEFT JOIN suppliers s ON s.id = j.supplier_id CROSS JOIN tenant_settings t
      WHERE j.id = $1`,
    [input.jobId],
  );
  if (job === null) throw new Error("That job wasn't found.");
  const quote = await latestQuote(tx, input.jobId);
  const option = quote?.options.find((o) => o.key === job.selected_option_key);
  if (!quote || !option || !job.supplier_id)
    throw new Error("The job needs a quote and a picked option before it's sold.");

  const picked = Object.values(job.selections).filter(Boolean);
  const descriptions: Record<string, string> = {};
  if (picked.length > 0) {
    const rows = await tx.query<{ item_number: string; description: string }>(
      `SELECT i.item_number, i.description FROM price_list_items i JOIN quotes q ON q.price_list_id = i.price_list_id
        WHERE q.id = $1 AND i.item_number = ANY($2::text[])`,
      [quote.id, picked],
    );
    for (const r of rows) descriptions[r.item_number] = r.description;
  }
  const lines = linesWithColors(option, job.selections, descriptions);
  const total = lines.reduce((sum, l) => sum + l.extendedCents, 0);
  const counter = await tx.one<{ n: string }>("SELECT app.next_counter('po_number', 5001) AS n");
  if (counter === null) throw new Error("PO number allocation returned nothing.");
  const poNumber = Number(counter.n);
  const po = await tx.one<{ id: string }>(
    `INSERT INTO purchase_orders (job_id, supplier_id, quote_id, po_number, option_key, lines, total_cents, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [
      input.jobId,
      job.supplier_id,
      quote.id,
      poNumber,
      option.key,
      JSON.stringify(lines),
      total,
      input.actorUserId ?? null,
    ],
  );
  if (po === null) throw new Error("PO insert returned nothing.");

  const rules = await getSendRules(tx);
  const rep = await tx.one<{ name: string; email: string | null; phone: string | null }>(
    "SELECT name, email, phone FROM supplier_reps WHERE supplier_id = $1 AND active ORDER BY name LIMIT 1",
    [job.supplier_id],
  );
  const address = `${job.street}, ${job.city}, ${job.state} ${job.zip}`;
  const lineText = lines
    .map(
      (l) =>
        `${l.itemNumber}  ${l.description}  ${l.quantity} ${l.uom}  @ ${money(l.unitCents)} = ${money(l.extendedCents)}`,
    )
    .join("\n");
  const poBody = [
    `Purchase order ${poNumber} from ${job.company_name}`,
    `Job ${job.job_number}, deliver to: ${address}`,
    "",
    lineText,
    "",
    `Material total before tax: ${money(total)}`,
  ].join("\n");

  const add = async (row: {
    kind: "homeowner_install_dates" | "supplier_po" | "supplier_rep_notice";
    channel: "email" | "sms";
    toName: string;
    toAddress: string | null;
    subject: string;
    body: string;
    status: { status: string; reason: string };
  }) =>
    tx.query(
      `INSERT INTO outbox (job_id, kind, channel, to_name, to_address, subject, body, status, reason, purchase_order_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        input.jobId,
        row.kind,
        row.channel,
        row.toName,
        row.toAddress,
        row.subject,
        row.body,
        row.status.status,
        row.status.reason,
        row.kind === "homeowner_install_dates" ? null : po.id,
      ],
    );

  await add({
    kind: "supplier_po",
    channel: "email",
    toName: rep?.name ?? job.supplier_name ?? "Supplier",
    toAddress: rep?.email ?? null,
    subject: `PO ${poNumber} · Job ${job.job_number} · ${job.city}`,
    body: poBody,
    status: statusFor(rules.supplier_po, rep?.email ? null : "Add your supplier rep's email to send POs."),
  });
  await add({
    kind: "supplier_rep_notice",
    channel: "sms",
    toName: rep?.name ?? "Supplier rep",
    toAddress: rep?.phone ?? null,
    subject: "",
    body: `New order from ${job.company_name}: PO ${poNumber}, job ${job.job_number}, ${lines.length} items, ${money(total)}. Delivery to ${job.city}. Full PO sent by email.`,
    status: statusFor(
      rules.supplier_rep_notice,
      rep?.phone ? "Texting isn't approved yet." : "Add your supplier rep's mobile number to text them.",
    ),
  });
  await queueInstallDates(tx, {
    jobId: input.jobId,
    ...(input.today ? { today: input.today } : {}),
    ...(input.appUrl ? { appUrl: input.appUrl } : {}),
    ...(input.actorUserId ? { actorUserId: input.actorUserId } : {}),
  });
  return { purchaseOrderId: po.id, poNumber };
}

export type OutboxItem = {
  id: string;
  jobId: string | null;
  jobLabel: string | null;
  kind: string;
  channel: "email" | "sms";
  toName: string;
  toAddress: string | null;
  subject: string;
  body: string;
  status: string;
  reason: string;
  createdAt: Date;
  /** The mailbox it went out from, once sent. */
  fromAddress: string | null;
};

export async function listOutbox(
  tx: TenantTx,
  options: { jobId?: string; statuses?: readonly string[] } = {},
): Promise<OutboxItem[]> {
  const where: string[] = [];
  const params: unknown[] = [];
  if (options.jobId) {
    params.push(options.jobId);
    where.push(`o.job_id = $${params.length}`);
  }
  if (options.statuses) {
    params.push(options.statuses);
    where.push(`o.status = ANY($${params.length}::text[])`);
  }
  const rows = await tx.query<{
    id: string;
    job_id: string | null;
    job_label: string | null;
    kind: string;
    channel: "email" | "sms";
    to_name: string;
    to_address: string | null;
    subject: string;
    body: string;
    status: string;
    reason: string;
    created_at: Date;
    from_address: string | null;
  }>(
    `SELECT o.id, o.job_id, COALESCE('#' || j.job_number::text || ' ', '') || c.name AS job_label, o.kind, o.channel,
            o.to_name, o.to_address, o.subject, o.body, o.status, o.reason, o.created_at, o.from_address
       FROM outbox o LEFT JOIN jobs j ON j.id = o.job_id LEFT JOIN customers c ON c.id = j.customer_id
      ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY o.created_at DESC LIMIT 200`,
    params,
  );
  return rows.map((r) => ({
    id: r.id,
    jobId: r.job_id,
    jobLabel: r.job_label,
    kind: r.kind,
    channel: r.channel,
    toName: r.to_name,
    toAddress: r.to_address,
    subject: r.subject,
    body: r.body,
    status: r.status,
    reason: r.reason,
    createdAt: r.created_at,
    fromAddress: r.from_address,
  }));
}

/**
 * Approve or cancel a message that's waiting, or put a failed one back in line.
 * Only messages in the right state change, and every decision is in the audit log.
 */
export async function decideOutbox(
  tx: TenantTx,
  input: { id: string; decision: "approve" | "cancel" | "retry"; actorUserId: string },
): Promise<boolean> {
  let sql: string;
  if (input.decision === "approve") {
    sql = `UPDATE outbox SET status = 'ready', reason = 'Goes out once email or texting is connected.',
             approved_by = $2, approved_at = now() WHERE id = $1 AND status = 'waiting_approval' RETURNING id`;
  } else if (input.decision === "retry") {
    sql = `UPDATE outbox SET status = CASE WHEN to_address IS NULL THEN 'needs_setup' ELSE 'ready' END,
             reason = CASE WHEN to_address IS NULL THEN 'Add the contact details to send this.'
                           ELSE 'Trying again once email or texting is connected.' END
            WHERE id = $1 AND status = 'failed' AND $2::uuid IS NOT NULL RETURNING id`;
  } else {
    sql = `UPDATE outbox SET status = 'cancelled', reason = '' WHERE id = $1
             AND status IN ('waiting_approval', 'ready', 'needs_setup', 'failed') AND $2::uuid IS NOT NULL RETURNING id`;
  }
  const rows = await tx.query(sql, [input.id, input.actorUserId]);
  if (rows.length > 0) {
    await tx.query("INSERT INTO audit_log (actor_user_id, action, entity, entity_id) VALUES ($1, $2, 'outbox', $3)", [
      input.actorUserId,
      `outbox.${input.decision}`,
      input.id,
    ]);
  }
  return rows.length > 0;
}

/** A lost job sends nothing: every message still waiting for it is cancelled, and open install offers end. */
export async function cancelJobMessages(tx: TenantTx, jobId: string): Promise<number> {
  const rows = await tx.query(
    `UPDATE outbox SET status = 'cancelled', reason = 'The job was marked lost.'
      WHERE job_id = $1 AND status IN ('waiting_approval', 'ready', 'needs_setup') RETURNING id`,
    [jobId],
  );
  await tx.query(
    "UPDATE install_offers SET cancelled_at = now() WHERE job_id = $1 AND picked_day IS NULL AND cancelled_at IS NULL",
    [jobId],
  );
  // The homeowner's portal link stops working too.
  await tx.query("UPDATE portal_links SET revoked_at = now() WHERE job_id = $1 AND revoked_at IS NULL", [jobId]);
  return rows.length;
}

export type PurchaseOrder = {
  id: string;
  poNumber: number;
  /** 0 for the original; 1, 2, … for each revision. */
  revision: number;
  status: "open" | "replaced" | "cancelled";
  supplierName: string;
  lines: MaterialLine[];
  totalCents: number;
  note: string;
  cancelReason: string | null;
  createdAt: Date;
  closedAt: Date | null;
};

/** Every PO and revision on the job, oldest first. The open one is what's on order. */
export async function jobPurchaseOrders(tx: TenantTx, jobId: string): Promise<PurchaseOrder[]> {
  const rows = await tx.query<{
    id: string;
    po_number: number;
    revision: number;
    status: PurchaseOrder["status"];
    supplier_name: string;
    lines: MaterialLine[];
    total_cents: number;
    note: string;
    cancel_reason: string | null;
    created_at: Date;
    closed_at: Date | null;
  }>(
    `SELECT p.id, p.po_number, p.revision, p.status, s.name AS supplier_name, p.lines, p.total_cents, p.note,
            p.cancel_reason, p.created_at, p.closed_at
       FROM purchase_orders p JOIN suppliers s ON s.id = p.supplier_id WHERE p.job_id = $1
      ORDER BY p.po_number, p.revision`,
    [jobId],
  );
  return rows.map((r) => ({
    id: r.id,
    poNumber: r.po_number,
    revision: r.revision,
    status: r.status,
    supplierName: r.supplier_name,
    lines: r.lines,
    totalCents: r.total_cents,
    note: r.note,
    cancelReason: r.cancel_reason,
    createdAt: r.created_at,
    closedAt: r.closed_at,
  }));
}

/**
 * Offers the homeowner their next three open install days: makes the private link and puts
 * the message in the outbox. Any earlier unsent date message for the job is cancelled, so the
 * homeowner never gets two sets of dates. Without a calendar or open days, the message waits
 * in the outbox and says what's missing.
 */
export async function queueInstallDates(
  tx: TenantTx,
  input: { jobId: string; today?: string; appUrl?: string; actorUserId?: string },
): Promise<{ ok: boolean; problem: string | null; link: string | null }> {
  const job = await tx.one<{
    customer_name: string;
    customer_email: string | null;
    customer_phone: string | null;
    company_name: string;
  }>(
    `SELECT c.name AS customer_name, c.email AS customer_email, c.phone AS customer_phone, t.company_name
       FROM jobs j JOIN customers c ON c.id = j.customer_id CROSS JOIN tenant_settings t WHERE j.id = $1`,
    [input.jobId],
  );
  if (job === null) throw new Error("That job wasn't found.");
  const rules = await getSendRules(tx);
  await tx.query(
    `UPDATE outbox SET status = 'cancelled', reason = 'Replaced by newer install dates.'
      WHERE job_id = $1 AND kind = 'homeowner_install_dates' AND status IN ('waiting_approval', 'ready', 'needs_setup')`,
    [input.jobId],
  );

  let problem: string | null = null;
  let link: string | null = null;
  let dates: string[] = [];
  if (!input.today || !input.appUrl) {
    problem = "The install calendar isn't set up yet, so there are no open dates to offer.";
  } else {
    const offer = await offerInstallDates(tx, {
      jobId: input.jobId,
      today: input.today,
      ...(input.actorUserId ? { actorUserId: input.actorUserId } : {}),
    });
    if (offer.ok) {
      link = `${input.appUrl.replace(/\/$/, "")}/pick/${offer.offer.token}`;
      dates = offer.offer.dates;
    } else {
      problem =
        offer.problem === "Set up the install calendar first."
          ? "The install calendar isn't set up yet, so there are no open dates to offer."
          : offer.problem;
    }
  }
  const first = job.customer_name.split(" ")[0] ?? job.customer_name;
  const to = job.customer_email ?? job.customer_phone;
  const body = link
    ? [
        `Hi ${first}, thanks for choosing ${job.company_name}! Here are three open install dates for your new roof:`,
        ...dates.map((d) => `- ${dayLabel(d)}`),
        "",
        `Pick the one that works best for you: ${link}`,
      ].join("\n")
    : `Hi ${first}, thanks for choosing ${job.company_name}. Here are three open install dates for your new roof. Tap the one that works best for you.`;
  const missing = problem ?? (to ? null : "Add the homeowner's email or mobile number to send this.");
  await tx.query(
    `INSERT INTO outbox (job_id, kind, channel, to_name, to_address, subject, body, status, reason)
     VALUES ($1, 'homeowner_install_dates', $2, $3, $4, $5, $6, $7, $8)`,
    [
      input.jobId,
      job.customer_email ? "email" : "sms",
      job.customer_name,
      to,
      `Pick your install date · ${job.company_name}`,
      body,
      statusFor(rules.homeowner_install_dates, missing).status,
      statusFor(rules.homeowner_install_dates, missing).reason,
    ],
  );
  return { ok: link !== null, problem, link };
}

function formatMoney(cents: number): string {
  return (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
}
