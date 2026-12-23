import { getDirectoryCarrier, listDirectory, normalizePhone, type DirectoryCarrier } from "./carrier-directory.js";
import type { Database, PlatformTx } from "./tenant-db.js";

/** Platform admin view of the directory: every carrier, open reports, and what's due a recheck. */
export const REVIEW_DAYS = 90;

export type AdminCarrier = DirectoryCarrier & { openReports: number; due: boolean; companiesUsing: number };

export async function adminCarriers(db: Database, today: string): Promise<AdminCarrier[]> {
  return db.platform(async (tx) => {
    const list = await listDirectory(tx, { includeArchived: true });
    const reports = await tx.query<{ carrier_id: string; n: string }>(
      "SELECT carrier_id, count(*) n FROM carrier_reports WHERE status = 'open' GROUP BY carrier_id",
    );
    const using = await tx.query<{ directory_id: string; n: string }>(
      "SELECT directory_id, count(DISTINCT tenant_id) n FROM insurance_carriers WHERE active AND directory_id IS NOT NULL GROUP BY directory_id",
    );
    const cutoff = addDays(today, -REVIEW_DAYS);
    return list.map((c) => ({
      ...c,
      openReports: Number(reports.find((r) => r.carrier_id === c.id)?.n ?? 0),
      companiesUsing: Number(using.find((u) => u.directory_id === c.id)?.n ?? 0),
      due: c.active && (c.verificationStatus !== "verified" || !c.verifiedOn || c.verifiedOn < cutoff),
    }));
  });
}

function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const STATUSES = ["verified", "researched", "needs_review", "unverified"] as const;

/** What an admin can set on a carrier; blank means "not known" (stored as nothing). */
export type CarrierFields = {
  slug: string;
  displayName: string;
  legalName: string;
  parentCompany: string;
  altNames: string;
  legacyNames: string;
  subsidiaries: string;
  naicCode: string;
  claimsPhone: string;
  claimsPhoneNote: string;
  existingClaimsPhone: string;
  customerServicePhone: string;
  claimsFax: string;
  newClaimEmail: string;
  existingClaimEmail: string;
  documentationEmail: string;
  supplementEmail: string;
  cocEmail: string;
  claimsUrl: string;
  portalUrl: string;
  mailingAddress: string;
  states: string;
  hours: string;
  instructions: string;
  sourceUrl: string;
  sourceNote: string;
  verifiedOn: string;
  verificationStatus: string;
};

const COLUMN: Record<keyof CarrierFields, string> = {
  slug: "slug",
  displayName: "display_name",
  legalName: "legal_name",
  parentCompany: "parent_company",
  altNames: "alt_names",
  legacyNames: "legacy_names",
  subsidiaries: "subsidiaries",
  naicCode: "naic_code",
  claimsPhone: "claims_phone",
  claimsPhoneNote: "claims_phone_note",
  existingClaimsPhone: "existing_claims_phone",
  customerServicePhone: "customer_service_phone",
  claimsFax: "claims_fax",
  newClaimEmail: "new_claim_email",
  existingClaimEmail: "existing_claim_email",
  documentationEmail: "documentation_email",
  supplementEmail: "supplement_email",
  cocEmail: "coc_email",
  claimsUrl: "claims_url",
  portalUrl: "portal_url",
  mailingAddress: "mailing_address",
  states: "states",
  hours: "hours",
  instructions: "instructions",
  sourceUrl: "source_url",
  sourceNote: "source_note",
  verifiedOn: "verified_on",
  verificationStatus: "verification_status",
};
const ARRAY_FIELDS = new Set<keyof CarrierFields>(["altNames", "legacyNames", "subsidiaries", "states"]);
const PHONE_FIELDS = new Set<keyof CarrierFields>([
  "claimsPhone",
  "existingClaimsPhone",
  "customerServicePhone",
  "claimsFax",
]);
const EMAIL_FIELDS = new Set<keyof CarrierFields>([
  "newClaimEmail",
  "existingClaimEmail",
  "documentationEmail",
  "supplementEmail",
  "cocEmail",
]);
const URL_FIELDS = new Set<keyof CarrierFields>(["claimsUrl", "portalUrl", "sourceUrl"]);

/** Checks the fields and turns them into stored values. Problems are in plain words. */
export function cleanCarrierFields(raw: Partial<CarrierFields>): {
  values: Record<string, unknown>;
  problems: string[];
} {
  const problems: string[] = [];
  const values: Record<string, unknown> = {};
  for (const key of Object.keys(COLUMN) as (keyof CarrierFields)[]) {
    if (raw[key] === undefined) continue;
    const text = String(raw[key] ?? "").trim();
    const col = COLUMN[key];
    if (ARRAY_FIELDS.has(key)) {
      const list = text
        .split(/[|;\n]/)
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 40);
      if (key === "states" && list.some((s) => !/^[A-Z]{2}$/.test(s.toUpperCase()))) {
        problems.push("States are two-letter codes, like TN | KY.");
      }
      values[col] = key === "states" ? list.map((s) => s.toUpperCase()) : list;
    } else if (PHONE_FIELDS.has(key)) {
      const p = text ? normalizePhone(text) : null;
      if (text && !p) problems.push(`Check the ${col.replace(/_/g, " ")} (10-digit US number).`);
      values[col] = p;
    } else if (EMAIL_FIELDS.has(key)) {
      const e = text.toLowerCase() || null;
      if (e && (!EMAIL.test(e) || e.length > 320)) problems.push(`Check the ${col.replace(/_/g, " ")}.`);
      values[col] = e;
    } else if (URL_FIELDS.has(key)) {
      if (text && !/^https:\/\/\S+$/.test(text))
        problems.push(`The ${col.replace(/_/g, " ")} must start with https://`);
      values[col] = text || null;
    } else if (key === "slug") {
      const s = text
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");
      if (!/^[a-z0-9-]{2,60}$/.test(s)) problems.push("Give the carrier a short id, like state-farm.");
      values[col] = s;
    } else if (key === "displayName") {
      if (!text || text.length > 100) problems.push("Enter the carrier's name.");
      values[col] = text;
    } else if (key === "naicCode") {
      if (text && !/^\d{5}$/.test(text)) problems.push("The NAIC code is 5 digits.");
      values[col] = text || null;
    } else if (key === "verifiedOn") {
      if (text && !/^\d{4}-\d{2}-\d{2}$/.test(text)) problems.push("Pick the date it was verified.");
      values[col] = text || null;
    } else if (key === "verificationStatus") {
      values[col] = (STATUSES as readonly string[]).includes(text) ? text : "unverified";
    } else {
      values[col] = text ? text.slice(0, key === "instructions" ? 2000 : 300) : null;
    }
  }
  // "Verified" needs a source and a date, so nobody can mark a guess as checked.
  if (values.verification_status === "verified" && (!values.source_url || !values.verified_on)) {
    problems.push("To mark a carrier verified, add the official source link and the date you checked it.");
  }
  return { values, problems };
}

function diff(
  before: DirectoryCarrier | null,
  values: Record<string, unknown>,
): Record<string, { from: unknown; to: unknown }> {
  if (!before) return Object.fromEntries(Object.entries(values).map(([k, v]) => [k, { from: null, to: v }]));
  const now: Record<string, unknown> = {
    slug: before.slug,
    display_name: before.name,
    legal_name: before.legalName,
    parent_company: before.parent,
    alt_names: before.altNames,
    legacy_names: before.legacyNames,
    naic_code: before.naicCode,
    claims_phone: before.claimsPhone,
    claims_phone_note: before.claimsPhoneNote,
    existing_claims_phone: before.existingClaimsPhone,
    customer_service_phone: before.customerServicePhone,
    claims_fax: before.claimsFax,
    new_claim_email: before.newClaimEmail,
    existing_claim_email: before.existingClaimEmail,
    documentation_email: before.documentationEmail,
    supplement_email: before.supplementEmail,
    coc_email: before.cocEmail,
    claims_url: before.claimsUrl,
    portal_url: before.portalUrl,
    mailing_address: before.mailingAddress,
    states: before.states,
    hours: before.hours,
    instructions: before.instructions,
    source_url: before.sourceUrl,
    source_note: before.sourceNote,
    verified_on: before.verifiedOn,
    verification_status: before.verificationStatus,
  };
  const out: Record<string, { from: unknown; to: unknown }> = {};
  for (const [k, v] of Object.entries(values)) {
    if (k === "subsidiaries") continue;
    if (JSON.stringify(now[k] ?? null) !== JSON.stringify(v ?? null)) out[k] = { from: now[k] ?? null, to: v };
  }
  return out;
}

async function write(
  tx: PlatformTx,
  id: string | null,
  values: Record<string, unknown>,
  actor: string,
): Promise<string> {
  const cols = Object.keys(values);
  if (id) {
    const sets = cols.map((c, i) => `${c} = $${i + 2}`).join(", ");
    await tx.query(
      `UPDATE carrier_directory SET ${sets}, updated_at = now(), updated_by = $${cols.length + 2} WHERE id = $1`,
      [id, ...cols.map((c) => values[c]), actor],
    );
    return id;
  }
  const row = await tx.one<{ id: string }>(
    `INSERT INTO carrier_directory (${cols.join(", ")}, updated_by) VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")}, $${cols.length + 1}) RETURNING id`,
    [...cols.map((c) => values[c]), actor],
  );
  return row?.id ?? "";
}

/** Adds or edits a directory carrier; every change is kept in its history with the source. */
export async function adminSaveCarrier(
  db: Database,
  input: { id?: string; fields: Partial<CarrierFields> },
  actorUserId: string,
): Promise<{ ok: true; id: string } | { ok: false; problems: string[] }> {
  const { values, problems } = cleanCarrierFields(input.fields);
  if (problems.length) return { ok: false, problems };
  return db.platform(async (tx) => {
    const before = input.id ? await getDirectoryCarrier(tx, input.id) : null;
    if (input.id && !before) return { ok: false as const, problems: ["That carrier wasn't found."] };
    const name = (values.display_name as string | undefined) ?? before?.name;
    const clash = await tx.one(
      "SELECT 1 FROM carrier_directory WHERE active AND (lower(display_name) = lower($1) OR slug = $2) AND id IS DISTINCT FROM $3::uuid",
      [name, (values.slug as string | undefined) ?? before?.slug ?? "", input.id ?? null],
    );
    if (clash) return { ok: false as const, problems: ["A carrier with that name or id is already in the directory."] };
    const changes = diff(before, values);
    const id = await write(tx, input.id ?? null, values, actorUserId);
    if (!before || Object.keys(changes).length) {
      await tx.query(
        "INSERT INTO carrier_directory_history (carrier_id, changed_by, action, changes, source) VALUES ($1, $2, $3, $4, $5)",
        [
          id,
          actorUserId,
          values.verification_status === "verified" && before?.verificationStatus !== "verified"
            ? "verified"
            : "edited",
          JSON.stringify(changes),
          (values.source_url as string | null) ?? before?.sourceUrl ?? null,
        ],
      );
    }
    return { ok: true as const, id };
  });
}

export async function adminArchiveCarrier(
  db: Database,
  id: string,
  archive: boolean,
  actorUserId: string,
): Promise<string | null> {
  return db.platform(async (tx) => {
    const done = await tx.query(
      "UPDATE carrier_directory SET active = $2, updated_at = now(), updated_by = $3 WHERE id = $1 RETURNING id",
      [id, !archive, actorUserId],
    );
    if (!done.length) return "That carrier wasn't found.";
    await tx.query("INSERT INTO carrier_directory_history (carrier_id, changed_by, action) VALUES ($1, $2, $3)", [
      id,
      actorUserId,
      archive ? "archived" : "restored",
    ]);
    return null;
  });
}

/**
 * Merges a duplicate into the carrier to keep. Companies' stars, overrides and claims move to it (their
 * private details are kept), the duplicate's names become alternate names, and the duplicate is archived.
 */
export async function adminMergeCarriers(
  db: Database,
  fromId: string,
  intoId: string,
  actorUserId: string,
): Promise<string | null> {
  if (fromId === intoId) return "Pick two different carriers.";
  return db.platform(async (tx) => {
    const from = await getDirectoryCarrier(tx, fromId);
    const into = await getDirectoryCarrier(tx, intoId);
    if (!from || !into) return "That carrier wasn't found.";
    if (!into.active) return "Merge into an active carrier.";
    // Companies that already use the kept carrier: point their claims there and retire the duplicate's row.
    await tx.query(
      `UPDATE job_claims c SET carrier_id = i.id
         FROM insurance_carriers f JOIN insurance_carriers i
           ON i.tenant_id = f.tenant_id AND i.division = f.division AND i.directory_id = $2 AND i.active
        WHERE c.carrier_id = f.id AND f.directory_id = $1`,
      [fromId, intoId],
    );
    await tx.query(
      `UPDATE carrier_contacts k SET carrier_id = i.id
         FROM insurance_carriers f JOIN insurance_carriers i
           ON i.tenant_id = f.tenant_id AND i.division = f.division AND i.directory_id = $2 AND i.active
        WHERE k.carrier_id = f.id AND f.directory_id = $1`,
      [fromId, intoId],
    );
    await tx.query(
      `UPDATE insurance_carriers f SET active = false
        WHERE f.directory_id = $1 AND EXISTS (SELECT 1 FROM insurance_carriers i WHERE i.tenant_id = f.tenant_id
              AND i.division = f.division AND i.directory_id = $2 AND i.active)`,
      [fromId, intoId],
    );
    await tx.query("UPDATE insurance_carriers SET directory_id = $2 WHERE directory_id = $1 AND active", [
      fromId,
      intoId,
    ]);
    await tx.query("UPDATE job_claims SET directory_carrier_id = $2 WHERE directory_carrier_id = $1", [fromId, intoId]);
    await tx.query("UPDATE carrier_reports SET carrier_id = $2 WHERE carrier_id = $1", [fromId, intoId]);
    const names = [
      ...new Set(
        [...into.altNames, from.name, ...from.altNames].filter((n) => n.toLowerCase() !== into.name.toLowerCase()),
      ),
    ];
    const legacy = [...new Set([...into.legacyNames, ...from.legacyNames])];
    await tx.query(
      "UPDATE carrier_directory SET alt_names = $2, legacy_names = $3, updated_at = now(), updated_by = $4 WHERE id = $1",
      [intoId, names.slice(0, 40), legacy.slice(0, 40), actorUserId],
    );
    await tx.query(
      "UPDATE carrier_directory SET active = false, merged_into = $2, updated_at = now(), updated_by = $3 WHERE id = $1",
      [fromId, intoId, actorUserId],
    );
    for (const [id, other] of [
      [fromId, into.name],
      [intoId, from.name],
    ] as const) {
      await tx.query(
        "INSERT INTO carrier_directory_history (carrier_id, changed_by, action, changes) VALUES ($1, $2, 'merged', $3)",
        [id, actorUserId, JSON.stringify({ with: other })],
      );
    }
    return null;
  });
}

export type CarrierReport = {
  id: string;
  carrierId: string;
  carrierName: string;
  companyName: string;
  field: string;
  note: string;
  status: string;
  createdAt: string;
};

/** Reports from companies about wrong details. Only the carrier, the company name and the note: no customer data. */
export async function adminCarrierReports(db: Database, status: "open" | "all" = "open"): Promise<CarrierReport[]> {
  return db.platform(async (tx) => {
    const rows = await tx.query<{
      id: string;
      carrier_id: string;
      carrier_name: string;
      company_name: string;
      field: string;
      note: string;
      status: string;
      created_at: string;
    }>(
      `SELECT r.id, r.carrier_id, d.display_name AS carrier_name, COALESCE(s.company_name, '') AS company_name, r.field, r.note,
              r.status, to_char(r.created_at, 'Mon DD, YYYY') AS created_at
         FROM carrier_reports r JOIN carrier_directory d ON d.id = r.carrier_id
         LEFT JOIN tenant_settings s ON s.tenant_id = r.tenant_id
        ${status === "open" ? "WHERE r.status = 'open'" : ""} ORDER BY r.created_at DESC LIMIT 200`,
    );
    return rows.map((r) => ({
      id: r.id,
      carrierId: r.carrier_id,
      carrierName: r.carrier_name,
      companyName: r.company_name,
      field: r.field,
      note: r.note,
      status: r.status,
      createdAt: r.created_at,
    }));
  });
}

export async function adminResolveReport(
  db: Database,
  id: string,
  approve: boolean,
  actorUserId: string,
): Promise<string | null> {
  return db.platform(async (tx) => {
    const r = await tx.one<{ carrier_id: string; note: string }>(
      "UPDATE carrier_reports SET status = $2, reviewed_by = $3, reviewed_at = now() WHERE id = $1 AND status = 'open' RETURNING carrier_id, note",
      [id, approve ? "approved" : "dismissed", actorUserId],
    );
    if (!r) return "That report wasn't found.";
    if (approve) {
      // Approving flags the carrier for a recheck; the admin then edits the details with a source.
      await tx.query(
        "UPDATE carrier_directory SET verification_status = 'needs_review' WHERE id = $1 AND verification_status <> 'needs_review'",
        [r.carrier_id],
      );
      await tx.query(
        "INSERT INTO carrier_directory_history (carrier_id, changed_by, action, changes) VALUES ($1, $2, 'report_approved', $3)",
        [r.carrier_id, actorUserId, JSON.stringify({ note: r.note })],
      );
    }
    return null;
  });
}

export async function carrierHistory(
  db: Database,
  carrierId: string,
): Promise<
  { action: string; at: string; by: string | null; changes: Record<string, unknown>; source: string | null }[]
> {
  return db.platform(async (tx) => {
    const rows = await tx.query<{
      action: string;
      at: string;
      by: string | null;
      changes: Record<string, unknown>;
      source: string | null;
    }>(
      `SELECT h.action, to_char(h.changed_at, 'Mon DD, YYYY') AS at, u.name AS by, h.changes, h.source
         FROM carrier_directory_history h LEFT JOIN users u ON u.id = h.changed_by
        WHERE h.carrier_id = $1 ORDER BY h.changed_at DESC LIMIT 100`,
      [carrierId],
    );
    return rows;
  });
}

// ---------- CSV ----------

export const CSV_COLUMNS = Object.values(COLUMN);
const FIELD_OF = Object.fromEntries(Object.entries(COLUMN).map(([k, v]) => [v, k])) as Record<
  string,
  keyof CarrierFields
>;

const csvCell = (v: unknown) => {
  const s = Array.isArray(v) ? v.join(" | ") : v === null || v === undefined ? "" : String(v);
  const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export async function exportCarriersCsv(db: Database): Promise<string> {
  const list = await db.platform((tx) => listDirectory(tx, { includeArchived: true }));
  const rows = list.map((c) =>
    [
      c.slug,
      c.name,
      c.legalName,
      c.parent,
      c.altNames,
      c.legacyNames,
      [],
      c.naicCode,
      c.claimsPhone,
      c.claimsPhoneNote,
      c.existingClaimsPhone,
      c.customerServicePhone,
      c.claimsFax,
      c.newClaimEmail,
      c.existingClaimEmail,
      c.documentationEmail,
      c.supplementEmail,
      c.cocEmail,
      c.claimsUrl,
      c.portalUrl,
      c.mailingAddress,
      c.states,
      c.hours,
      c.instructions,
      c.sourceUrl,
      c.sourceNote,
      c.verifiedOn,
      c.verificationStatus,
    ]
      .map(csvCell)
      .join(","),
  );
  return [CSV_COLUMNS.join(","), ...rows].join("\n");
}

/** Splits CSV text into rows of cells (quotes and commas inside quotes handled). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

/**
 * Imports carriers from CSV (same columns as the export). New slugs are added. For a carrier already
 * verified, a row that isn't itself verified (with a source and date) doesn't overwrite anything: the carrier
 * is flagged for review and the proposed change is kept in its history.
 */
export async function importCarriersCsv(
  db: Database,
  text: string,
  actorUserId: string,
): Promise<{ added: number; updated: number; flagged: number; problems: string[] }> {
  const rows = parseCsv(text.replace(/^\uFEFF/, ""));
  const head = (rows.shift() ?? []).map((h) => h.trim().toLowerCase());
  const out = { added: 0, updated: 0, flagged: 0, problems: [] as string[] };
  if (!head.includes("slug") || !head.includes("display_name")) {
    return { ...out, problems: ["The first row must have the column names, including slug and display_name."] };
  }
  if (rows.length > 2000) return { ...out, problems: ["Import up to 2,000 carriers at a time."] };
  for (const [n, cells] of rows.entries()) {
    const fields: Partial<CarrierFields> = {};
    head.forEach((h, i) => {
      const key = FIELD_OF[h];
      if (key) fields[key] = (cells[i] ?? "").replace(/^'(?=[=+\-@])/, "");
    });
    const { values, problems } = cleanCarrierFields(fields);
    if (problems.length) {
      out.problems.push(`Row ${n + 2}: ${problems.join(" ")}`);
      continue;
    }
    await db.platform(async (tx) => {
      const have = await tx.one<{ id: string; verification_status: string }>(
        "SELECT id, verification_status FROM carrier_directory WHERE slug = $1",
        [values.slug],
      );
      if (!have) {
        const id = await write(tx, null, values, actorUserId);
        await tx.query(
          "INSERT INTO carrier_directory_history (carrier_id, changed_by, action, changes, source) VALUES ($1, $2, 'imported', $3, $4)",
          [id, actorUserId, JSON.stringify({}), values.source_url ?? null],
        );
        out.added++;
        return;
      }
      const before = await getDirectoryCarrier(tx, have.id);
      const changes = diff(before, values);
      if (Object.keys(changes).length === 0) return;
      if (have.verification_status === "verified" && values.verification_status !== "verified") {
        await tx.query("UPDATE carrier_directory SET verification_status = 'needs_review' WHERE id = $1", [have.id]);
        await tx.query(
          "INSERT INTO carrier_directory_history (carrier_id, changed_by, action, changes, source) VALUES ($1, $2, 'flagged', $3, 'CSV import (not applied: unverified)')",
          [have.id, actorUserId, JSON.stringify(changes)],
        );
        out.flagged++;
        return;
      }
      await write(tx, have.id, values, actorUserId);
      await tx.query(
        "INSERT INTO carrier_directory_history (carrier_id, changed_by, action, changes, source) VALUES ($1, $2, 'imported', $3, $4)",
        [have.id, actorUserId, JSON.stringify(changes), values.source_url ?? null],
      );
      out.updated++;
    });
  }
  return out;
}

// ---------- Link checks ----------

export type LinkCheck = { carrierId: string; name: string; url: string; ok: boolean; status: number | string };

/**
 * Checks that each active carrier's claims and portal links still answer. A link that doesn't is flagged for
 * review; nothing is overwritten. Phone numbers and emails can't be checked automatically and stay as they are.
 * `fetcher` is passed in so tests don't touch the internet.
 */
export async function checkCarrierLinks(
  db: Database,
  actorUserId: string | null,
  fetcher: (url: string) => Promise<number> = defaultFetcher,
): Promise<LinkCheck[]> {
  const list = (await db.platform((tx) => listDirectory(tx))).filter((c) => c.claimsUrl || c.portalUrl);
  const results: LinkCheck[] = [];
  for (const c of list) {
    for (const url of [...new Set([c.claimsUrl, c.portalUrl].filter((u): u is string => Boolean(u)))]) {
      let status: number | string;
      try {
        status = await fetcher(url);
      } catch (e) {
        status = e instanceof Error ? e.message.slice(0, 60) : "failed";
      }
      const ok = typeof status === "number" && status < 400;
      results.push({ carrierId: c.id, name: c.name, url, ok, status });
      if (!ok) {
        await db.platform(async (tx) => {
          await tx.query("UPDATE carrier_directory SET verification_status = 'needs_review' WHERE id = $1", [c.id]);
          await tx.query(
            "INSERT INTO carrier_directory_history (carrier_id, changed_by, action, changes, source) VALUES ($1, $2, 'flagged', $3, 'Automatic link check')",
            [c.id, actorUserId, JSON.stringify({ url, status })],
          );
        });
      }
    }
  }
  return results;
}

async function defaultFetcher(url: string): Promise<number> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 10_000);
  try {
    // Some sites refuse HEAD; a GET without reading the body is just as cheap here.
    const r = await fetch(url, {
      method: "GET",
      redirect: "follow",
      signal: ctl.signal,
      headers: { "User-Agent": "RooferPrime carrier link check" },
    });
    return r.status;
  } finally {
    clearTimeout(t);
  }
}

// ---------- Scheduled 90-day check ----------

export type AutoCheckOutcome = "confirmed" | "flagged" | "unreachable";
export type AutoCheck = {
  carrierId: string;
  name: string;
  url: string | null;
  outcome: AutoCheckOutcome;
  detail: string;
};
export type PageFetch = { status: number | string; text: string };

/** Carriers checked per run. A daily run gets through every due carrier in about a week. */
export const AUTO_CHECK_BATCH = 8;

/**
 * The scheduled check. Takes the active carriers that are due (not verified in the last 90 days) and that it
 * hasn't looked at in the last week, oldest first, and reads each one's official page:
 *  - The claims number on file is on the page: recorded as verified today, with that page as the source.
 *  - The page loads but the number isn't on it, or the page is gone (404/410, no such site): flagged for a
 *    platform admin. Some sites draw their numbers with scripts, so a flag means "check by hand", not "wrong".
 *  - The site refuses or times out (bot blocks, outages): nothing changes; it is tried again next week.
 * Contact details are never changed here. Carriers already flagged are left for the admin (they're in the
 * review list already).
 * `fetchPage` is passed in so tests don't touch the internet.
 */
export async function runCarrierAutoCheck(
  db: Database,
  today: string,
  opts: { limit?: number; fetchPage?: (url: string) => Promise<PageFetch> } = {},
): Promise<AutoCheck[]> {
  const fetchPage = opts.fetchPage ?? defaultPageFetch;
  const cutoff = addDays(today, -REVIEW_DAYS);
  const weekAgo = addDays(today, -7);
  const due = await db.platform((tx) =>
    tx.query<{
      id: string;
      display_name: string;
      claims_phone: string | null;
      source_url: string | null;
      claims_url: string | null;
      verification_status: string;
    }>(
      `SELECT id, display_name, claims_phone, source_url, claims_url, verification_status
         FROM carrier_directory
        WHERE active AND verification_status <> 'needs_review'
          AND (verified_on IS NULL OR verified_on < $1::date)
          AND (last_auto_check_on IS NULL OR last_auto_check_on <= $2::date)
        ORDER BY last_auto_check_on NULLS FIRST, verified_on NULLS FIRST, display_name
        LIMIT $3`,
      [cutoff, weekAgo, Math.max(1, Math.min(opts.limit ?? AUTO_CHECK_BATCH, 50))],
    ),
  );

  const out: AutoCheck[] = [];
  for (const c of due) {
    const url = c.source_url ?? c.claims_url;
    let outcome: AutoCheckOutcome;
    let detail: string;
    if (!url) {
      outcome = "flagged";
      detail = "No official page on file to check against";
    } else if (!c.claims_phone) {
      outcome = "flagged";
      detail = "No claims number on file to check";
    } else {
      let page: PageFetch;
      try {
        page = await fetchPage(url);
      } catch (e) {
        page = { status: e instanceof Error ? e.message.slice(0, 60) : "failed", text: "" };
      }
      const gone =
        page.status === 404 ||
        page.status === 410 ||
        (typeof page.status === "string" && /ENOTFOUND|getaddrinfo|EAI_AGAIN/i.test(page.status));
      if (typeof page.status === "number" && page.status < 400) {
        if (pageHasPhone(page.text, c.claims_phone)) {
          outcome = "confirmed";
          detail = `Claims number ${c.claims_phone} found on the official page`;
        } else {
          outcome = "flagged";
          detail = `Claims number ${c.claims_phone} not found on the official page (it may be drawn by a script) — check by hand`;
        }
      } else if (gone) {
        outcome = "flagged";
        detail = `Official page no longer answers (${page.status})`;
      } else {
        outcome = "unreachable";
        detail = `Site didn't let the check through (${page.status}); will try again next week`;
      }
    }

    await db.platform(async (tx) => {
      await tx.query(
        "UPDATE carrier_directory SET last_auto_check_on = $2::date, last_auto_check_result = $3 WHERE id = $1",
        [c.id, today, detail.slice(0, 300)],
      );
      if (outcome === "confirmed" && c.verification_status !== "needs_review") {
        await tx.query(
          "UPDATE carrier_directory SET verification_status = 'verified', verified_on = $2::date, source_url = $3, updated_at = now() WHERE id = $1",
          [c.id, today, url],
        );
        await tx.query(
          "INSERT INTO carrier_directory_history (carrier_id, action, changes, source) VALUES ($1, 'verified', $2, $3)",
          [c.id, JSON.stringify({ verified_on: today, check: "automatic", claims_phone: c.claims_phone }), url],
        );
      } else if (outcome === "flagged" && c.verification_status !== "needs_review") {
        await tx.query(
          "UPDATE carrier_directory SET verification_status = 'needs_review', updated_at = now() WHERE id = $1",
          [c.id],
        );
        await tx.query(
          "INSERT INTO carrier_directory_history (carrier_id, action, changes, source) VALUES ($1, 'flagged', $2, $3)",
          [c.id, JSON.stringify({ reason: detail, check: "automatic" }), url ?? "Automatic 90-day check"],
        );
      }
    });
    out.push({ carrierId: c.id, name: c.display_name, url, outcome, detail });
  }
  return out;
}

/** When the scheduled check last looked at a carrier, and what it found (for the admin page). */
export async function lastAutoCheck(db: Database, carrierId: string): Promise<{ on: string; result: string } | null> {
  const rows = await db.platform((tx) =>
    tx.query<{ on: string | null; result: string | null }>(
      "SELECT last_auto_check_on::text AS on, last_auto_check_result AS result FROM carrier_directory WHERE id = $1",
      [carrierId],
    ),
  );
  const r = rows[0];
  return r?.on ? { on: r.on, result: r.result ?? "" } : null;
}

/** True when the 10-digit number appears in the page, however it's written (800-555-1234, (800) 555.1234…). */
export function pageHasPhone(text: string, phone10: string): boolean {
  if (!/^[0-9]{10}$/.test(phone10)) return false;
  const [a, b, c] = [phone10.slice(0, 3), phone10.slice(3, 6), phone10.slice(6)];
  // The three groups, at most a few separators apart, not glued to other digits.
  return new RegExp(`(?<![0-9])(?:1[^0-9]{0,3})?${a}[^0-9]{0,3}${b}[^0-9]{0,3}${c}(?![0-9])`).test(text);
}

async function defaultPageFetch(url: string): Promise<PageFetch> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 6_000);
  try {
    const r = await fetch(url, {
      method: "GET",
      redirect: "follow",
      signal: ctl.signal,
      headers: { "User-Agent": "RooferPrime carrier directory check" },
    });
    if (r.status >= 400) return { status: r.status, text: "" };
    const text = (await r.text()).slice(0, 2_000_000);
    return { status: r.status, text };
  } finally {
    clearTimeout(t);
  }
}
