import type { TenantTx } from "./tenant-db.js";

/** A carrier from the shared directory, as stored. */
export type DirectoryCarrier = {
  id: string;
  slug: string;
  name: string;
  legalName: string | null;
  parent: string | null;
  altNames: string[];
  legacyNames: string[];
  naicCode: string | null;
  claimsPhone: string | null;
  claimsPhoneNote: string | null;
  existingClaimsPhone: string | null;
  customerServicePhone: string | null;
  claimsFax: string | null;
  newClaimEmail: string | null;
  existingClaimEmail: string | null;
  documentationEmail: string | null;
  supplementEmail: string | null;
  cocEmail: string | null;
  claimsUrl: string | null;
  portalUrl: string | null;
  mailingAddress: string | null;
  states: string[];
  hours: string | null;
  instructions: string | null;
  sourceUrl: string | null;
  sourceNote: string | null;
  verifiedOn: string | null;
  verificationStatus: "verified" | "researched" | "needs_review" | "unverified";
  active: boolean;
  updatedAt: string;
};

const DIR_COLS = `id, slug, display_name, legal_name, parent_company, alt_names, legacy_names, naic_code, claims_phone,
  claims_phone_note, existing_claims_phone, customer_service_phone, claims_fax, new_claim_email, existing_claim_email,
  documentation_email, supplement_email, coc_email, claims_url, portal_url, mailing_address, states, hours,
  instructions, source_url, source_note, verified_on::text AS verified_on, verification_status, active,
  updated_at::text AS updated_at`;

type DirRow = {
  id: string;
  slug: string;
  display_name: string;
  legal_name: string | null;
  parent_company: string | null;
  alt_names: string[];
  legacy_names: string[];
  naic_code: string | null;
  claims_phone: string | null;
  claims_phone_note: string | null;
  existing_claims_phone: string | null;
  customer_service_phone: string | null;
  claims_fax: string | null;
  new_claim_email: string | null;
  existing_claim_email: string | null;
  documentation_email: string | null;
  supplement_email: string | null;
  coc_email: string | null;
  claims_url: string | null;
  portal_url: string | null;
  mailing_address: string | null;
  states: string[];
  hours: string | null;
  instructions: string | null;
  source_url: string | null;
  source_note: string | null;
  verified_on: string | null;
  verification_status: DirectoryCarrier["verificationStatus"];
  active: boolean;
  updated_at: string;
};

export function toDirectoryCarrier(r: DirRow): DirectoryCarrier {
  return {
    id: r.id,
    slug: r.slug,
    name: r.display_name,
    legalName: r.legal_name,
    parent: r.parent_company,
    altNames: r.alt_names ?? [],
    legacyNames: r.legacy_names ?? [],
    naicCode: r.naic_code,
    claimsPhone: r.claims_phone,
    claimsPhoneNote: r.claims_phone_note,
    existingClaimsPhone: r.existing_claims_phone,
    customerServicePhone: r.customer_service_phone,
    claimsFax: r.claims_fax,
    newClaimEmail: r.new_claim_email,
    existingClaimEmail: r.existing_claim_email,
    documentationEmail: r.documentation_email,
    supplementEmail: r.supplement_email,
    cocEmail: r.coc_email,
    claimsUrl: r.claims_url,
    portalUrl: r.portal_url,
    mailingAddress: r.mailing_address,
    states: r.states ?? [],
    hours: r.hours,
    instructions: r.instructions,
    sourceUrl: r.source_url,
    sourceNote: r.source_note,
    verifiedOn: r.verified_on,
    verificationStatus: r.verification_status,
    active: r.active,
    updatedAt: r.updated_at,
  };
}

export async function listDirectory(
  tx: { query: TenantTx["query"] },
  options: { includeArchived?: boolean } = {},
): Promise<DirectoryCarrier[]> {
  const rows = await tx.query<DirRow>(
    `SELECT ${DIR_COLS} FROM carrier_directory ${options.includeArchived ? "" : "WHERE active"} ORDER BY lower(display_name)`,
  );
  return rows.map(toDirectoryCarrier);
}

export async function getDirectoryCarrier(tx: { one: TenantTx["one"] }, id: string): Promise<DirectoryCarrier | null> {
  if (!UUID.test(id)) return null;
  const r = await tx.one<DirRow>(`SELECT ${DIR_COLS} FROM carrier_directory WHERE id = $1`, [id]);
  return r ? toDirectoryCarrier(r) : null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

// ---------- Phone numbers ----------

/** "800-732-5246", "(800) 732 5246", "+1 800..." → "8007325246"; null if it isn't a US number. */
export function normalizePhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let d = raw.replace(/\D/g, "");
  if (d.length === 11 && d.startsWith("1")) d = d.slice(1);
  return /^[2-9]\d{9}$/.test(d) ? d : null;
}

/** "8007325246" → "800-732-5246". */
export function formatPhone10(d: string): string {
  return `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`;
}

/** The phone's own dialer link: tel:+18007325246. */
export function telLink(d: string): string {
  return `tel:+1${d}`;
}

// ---------- Search ----------

const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter((w) => w && !["the", "insurance", "ins", "co", "company", "of", "inc", "group", "and"].includes(w));

/** How well a carrier's names match what was typed: 0 for no match, higher is better. */
export function carrierMatchScore(
  term: string,
  names: { name: string; alt: string[]; legacy: string[]; parent: string | null },
): number {
  const t = term.trim().toLowerCase();
  if (!t) return 1;
  const all = [names.name, ...names.alt, ...names.legacy];
  if (all.some((n) => n.toLowerCase() === t)) return 100;
  if (names.name.toLowerCase().startsWith(t)) return 80;
  if (all.some((n) => n.toLowerCase().startsWith(t))) return 70;
  const tw = words(t);
  if (tw.length === 0) return 0;
  // Every typed word starts a word of one name, in any order ("farm bureau tennessee", "TN Farm Bureau").
  const hit = (n: string) => {
    const nw = words(n);
    return tw.every((w) => nw.some((x) => x.startsWith(w)));
  };
  if (hit(names.name)) return 60;
  if (all.some(hit)) return 50;
  if (names.parent && hit(names.parent)) return 20;
  return 0;
}

/** One search result: a directory carrier (with any company override) or the company's own local carrier. */
export type CarrierHit = {
  key: string;
  directoryId: string | null;
  companyCarrierId: string | null;
  name: string;
  parent: string | null;
  claimsPhone: string | null;
  favorite: boolean;
  local: boolean;
  /** Names that matched, to tell look-alike carriers apart. */
  alsoKnownAs: string[];
};

/** Carriers matching what was typed: the shared directory plus this company's own, favorites first. */
export async function searchCarriers(tx: TenantTx, term: string, limit = 12): Promise<CarrierHit[]> {
  const dir = await listDirectory(tx);
  const mine = await tx.query<{
    id: string;
    name: string;
    directory_id: string | null;
    claims_phone: string | null;
    favorite: boolean;
  }>("SELECT id, name, directory_id, claims_phone, favorite FROM insurance_carriers WHERE active");
  const byDir = new Map(mine.filter((m) => m.directory_id).map((m) => [m.directory_id as string, m]));
  const hits: (CarrierHit & { score: number })[] = [];
  for (const d of dir) {
    const score = carrierMatchScore(term, { name: d.name, alt: d.altNames, legacy: d.legacyNames, parent: d.parent });
    if (score === 0) continue;
    const own = byDir.get(d.id);
    hits.push({
      key: `d:${d.id}`,
      directoryId: d.id,
      companyCarrierId: own?.id ?? null,
      name: d.name,
      parent: d.parent,
      claimsPhone: own?.claims_phone ?? d.claimsPhone,
      favorite: own?.favorite ?? false,
      local: false,
      alsoKnownAs: [...d.altNames, ...d.legacyNames].slice(0, 4),
      score,
    });
  }
  for (const m of mine) {
    if (m.directory_id) continue;
    const score = carrierMatchScore(term, { name: m.name, alt: [], legacy: [], parent: null });
    if (score === 0) continue;
    hits.push({
      key: `c:${m.id}`,
      directoryId: null,
      companyCarrierId: m.id,
      name: m.name,
      parent: null,
      claimsPhone: m.claims_phone,
      favorite: m.favorite,
      local: true,
      alsoKnownAs: [],
      score,
    });
  }
  hits.sort((a, b) => b.score - a.score || Number(b.favorite) - Number(a.favorite) || a.name.localeCompare(b.name));
  return hits.slice(0, limit).map(({ score: _score, ...h }) => h);
}

// ---------- The contact card for a job ----------

/** Who to contact and how, with the company's own overrides and the claim's adjusters on top. */
export type CarrierCard = {
  name: string;
  directoryId: string | null;
  companyCarrierId: string | null;
  claimsPhone: string | null;
  claimsPhoneNote: string | null;
  existingClaimsPhone: string | null;
  customerServicePhone: string | null;
  claimsFax: string | null;
  newClaimEmail: string | null;
  existingClaimEmail: string | null;
  /** Where documents can go: only addresses published for documents (never a new-claim address). */
  documentationEmail: string | null;
  supplementEmail: string | null;
  cocEmail: string | null;
  portalUrl: string | null;
  mailingAddress: string | null;
  hours: string | null;
  instructions: string | null;
  companyNotes: string | null;
  localOffice: string | null;
  verificationStatus: DirectoryCarrier["verificationStatus"] | "company";
  verifiedOn: string | null;
  sourceNote: string | null;
  contacts: {
    id: string;
    name: string;
    role: string;
    phone: string | null;
    email: string | null;
    area: string | null;
  }[];
};

export async function carrierCard(
  tx: TenantTx,
  ref: { directoryId?: string | null; companyCarrierId?: string | null },
): Promise<CarrierCard | null> {
  let own: {
    id: string;
    name: string;
    directory_id: string | null;
    claims_email: string | null;
    claims_phone: string | null;
    claims_phone_note: string | null;
    documentation_email: string | null;
    supplement_email: string | null;
    claims_url: string | null;
    local_office: string | null;
    notes: string | null;
  } | null = null;
  const ownCols =
    "id, name, directory_id, claims_email, claims_phone, claims_phone_note, documentation_email, supplement_email, claims_url, local_office, notes";
  if (ref.companyCarrierId && UUID.test(ref.companyCarrierId)) {
    own = await tx.one(`SELECT ${ownCols} FROM insurance_carriers WHERE id = $1`, [ref.companyCarrierId]);
  } else if (ref.directoryId && UUID.test(ref.directoryId)) {
    own = await tx.one(`SELECT ${ownCols} FROM insurance_carriers WHERE directory_id = $1 AND active`, [
      ref.directoryId,
    ]);
  }
  const dirId = own?.directory_id ?? (ref.directoryId && UUID.test(ref.directoryId) ? ref.directoryId : null);
  const d = dirId ? await getDirectoryCarrier(tx, dirId) : null;
  if (!d && !own) return null;
  const contacts = own
    ? await tx.query<{
        id: string;
        name: string;
        role: string;
        phone: string | null;
        email: string | null;
        area: string | null;
      }>(
        "SELECT id, name, role, phone, email, area FROM carrier_contacts WHERE carrier_id = $1 AND active ORDER BY name",
        [own.id],
      )
    : [];
  // A company's own value wins; otherwise the directory's.
  const pick = <T>(mine: T | null | undefined, theirs: T | null | undefined): T | null => mine ?? theirs ?? null;
  return {
    name: d?.name ?? own?.name ?? "",
    directoryId: d?.id ?? null,
    companyCarrierId: own?.id ?? null,
    claimsPhone: pick(own?.claims_phone, d?.claimsPhone),
    claimsPhoneNote: own?.claims_phone ? own.claims_phone_note : pick(own?.claims_phone_note, d?.claimsPhoneNote),
    existingClaimsPhone: d?.existingClaimsPhone ?? null,
    customerServicePhone: d?.customerServicePhone ?? null,
    claimsFax: d?.claimsFax ?? null,
    newClaimEmail: d?.newClaimEmail ?? null,
    existingClaimEmail: d?.existingClaimEmail ?? null,
    // The company's own confirmed claims email (from before the directory) counts as a documents address.
    documentationEmail: pick(own?.documentation_email ?? own?.claims_email, d?.documentationEmail),
    supplementEmail: pick(own?.supplement_email, d?.supplementEmail),
    cocEmail: d?.cocEmail ?? null,
    portalUrl: pick(own?.claims_url, d?.portalUrl ?? d?.claimsUrl),
    mailingAddress: d?.mailingAddress ?? null,
    hours: d?.hours ?? null,
    instructions: d?.instructions ?? null,
    companyNotes: own?.notes ?? null,
    localOffice: own?.local_office ?? null,
    verificationStatus: d ? d.verificationStatus : "company",
    verifiedOn: d?.verifiedOn ?? null,
    sourceNote: d?.sourceNote ?? null,
    contacts,
  };
}

/** The company's own row for a directory carrier, made the first time it's used (no overrides yet). */
export async function companyCarrierFor(tx: TenantTx, directoryId: string): Promise<string | null> {
  const d = await getDirectoryCarrier(tx, directoryId);
  if (!d || !d.active) return null;
  const have = await tx.one<{ id: string }>("SELECT id FROM insurance_carriers WHERE directory_id = $1 AND active", [
    directoryId,
  ]);
  if (have) return have.id;
  // An older company carrier with the same name becomes this carrier's override (its email is kept).
  const same = await tx.one<{ id: string }>(
    "SELECT id FROM insurance_carriers WHERE active AND directory_id IS NULL AND lower(name) = lower($1)",
    [d.name],
  );
  if (same) {
    await tx.query("UPDATE insurance_carriers SET directory_id = $2 WHERE id = $1", [same.id, directoryId]);
    return same.id;
  }
  const row = await tx.one<{ id: string }>(
    "INSERT INTO insurance_carriers (name, directory_id) VALUES ($1, $2) RETURNING id",
    [d.name.slice(0, 80), directoryId],
  );
  return row?.id ?? null;
}

/** A company's private changes to a carrier: its own claims number, document emails, office, notes, favorite. */
export async function saveCarrierOverride(
  tx: TenantTx,
  companyCarrierId: string,
  input: {
    claimsPhone?: string;
    claimsPhoneNote?: string;
    documentationEmail?: string;
    supplementEmail?: string;
    claimsUrl?: string;
    localOffice?: string;
    notes?: string;
    favorite?: boolean;
  },
): Promise<string[]> {
  const problems: string[] = [];
  const phone = input.claimsPhone?.trim() ? normalizePhone(input.claimsPhone) : null;
  if (input.claimsPhone?.trim() && !phone) problems.push("Enter the claims phone like 800-555-1234.");
  const email = (v?: string) => (v ?? "").trim().toLowerCase() || null;
  for (const [label, v] of [
    ["documents", email(input.documentationEmail)],
    ["supplements", email(input.supplementEmail)],
  ] as const) {
    if (v && (!EMAIL.test(v) || v.length > 320)) problems.push(`Check the ${label} email address.`);
  }
  const url = (input.claimsUrl ?? "").trim() || null;
  if (url && !/^https:\/\/\S+$/.test(url)) problems.push("The claims website should start with https://");
  if (problems.length) return problems;
  const done = await tx.query(
    `UPDATE insurance_carriers SET claims_phone = $2, claims_phone_note = $3, documentation_email = $4,
            supplement_email = $5, claims_url = $6, local_office = $7, notes = $8, favorite = $9
      WHERE id = $1 AND active RETURNING id`,
    [
      companyCarrierId,
      phone,
      (input.claimsPhoneNote ?? "").trim().slice(0, 200) || null,
      email(input.documentationEmail),
      email(input.supplementEmail),
      url,
      (input.localOffice ?? "").trim().slice(0, 300) || null,
      (input.notes ?? "").trim().slice(0, 2000) || null,
      Boolean(input.favorite),
    ],
  );
  return done.length ? [] : ["That carrier wasn't found."];
}

/** A preferred adjuster or office contact for one of the company's carriers. */
export async function saveCarrierContact(
  tx: TenantTx,
  input: { carrierId: string; name: string; role: string; phone?: string; email?: string; area?: string },
): Promise<string[]> {
  const name = input.name.trim().slice(0, 80);
  const problems: string[] = [];
  if (!name) problems.push("Enter the contact's name.");
  const phone = input.phone?.trim() ? normalizePhone(input.phone) : null;
  if (input.phone?.trim() && !phone) problems.push("Enter the phone like 615-555-1234.");
  const email = (input.email ?? "").trim().toLowerCase() || null;
  if (email && !EMAIL.test(email)) problems.push("Check the email address.");
  const role = ["field_adjuster", "desk_adjuster", "adjuster", "office", "other"].includes(input.role)
    ? input.role
    : "adjuster";
  if (problems.length) return problems;
  const owner = await tx.one("SELECT 1 FROM insurance_carriers WHERE id = $1 AND active", [input.carrierId]);
  if (!owner) return ["That carrier wasn't found."];
  await tx.query(
    "INSERT INTO carrier_contacts (carrier_id, name, role, phone, email, area) VALUES ($1, $2, $3, $4, $5, $6)",
    [input.carrierId, name, role, phone, email, (input.area ?? "").trim().slice(0, 120) || null],
  );
  return [];
}

export async function retireCarrierContact(tx: TenantTx, id: string): Promise<void> {
  if (UUID.test(id)) await tx.query("UPDATE carrier_contacts SET active = false WHERE id = $1", [id]);
}

/** Someone says a directory carrier's details are out of date; platform admins review it. */
export async function reportCarrier(
  tx: TenantTx,
  input: { carrierId: string; field: string; note: string; userId: string },
): Promise<string[]> {
  const note = input.note.trim().slice(0, 1000);
  if (!note) return ["Say what's wrong (for example the right number)."];
  const field = ["claims_phone", "email", "website", "address", "name", "other"].includes(input.field)
    ? input.field
    : "other";
  if (!(await getDirectoryCarrier(tx, input.carrierId))) return ["That carrier wasn't found."];
  await tx.query("INSERT INTO carrier_reports (carrier_id, user_id, field, note) VALUES ($1, $2, $3, $4)", [
    input.carrierId,
    input.userId,
    field,
    note,
  ]);
  return [];
}

/** The company's own carriers (stars, overrides and local ones), with their preferred contacts. */
export type CompanyCarrier = {
  id: string;
  name: string;
  directoryId: string | null;
  directoryPhone: string | null;
  claimsEmail: string | null;
  claimsPhone: string | null;
  claimsPhoneNote: string | null;
  documentationEmail: string | null;
  supplementEmail: string | null;
  claimsUrl: string | null;
  localOffice: string | null;
  notes: string | null;
  favorite: boolean;
  contacts: {
    id: string;
    name: string;
    role: string;
    phone: string | null;
    email: string | null;
    area: string | null;
  }[];
};

export async function listCompanyCarriers(tx: TenantTx): Promise<CompanyCarrier[]> {
  const rows = await tx.query<{
    id: string;
    name: string;
    directory_id: string | null;
    directory_phone: string | null;
    claims_email: string | null;
    claims_phone: string | null;
    claims_phone_note: string | null;
    documentation_email: string | null;
    supplement_email: string | null;
    claims_url: string | null;
    local_office: string | null;
    notes: string | null;
    favorite: boolean;
  }>(
    `SELECT k.id, COALESCE(d.display_name, k.name) AS name, k.directory_id, d.claims_phone AS directory_phone,
            k.claims_email, k.claims_phone, k.claims_phone_note, k.documentation_email, k.supplement_email, k.claims_url,
            k.local_office, k.notes, k.favorite
       FROM insurance_carriers k LEFT JOIN carrier_directory d ON d.id = k.directory_id
      WHERE k.active ORDER BY k.favorite DESC, lower(COALESCE(d.display_name, k.name))`,
  );
  const contacts = await tx.query<{
    id: string;
    carrier_id: string;
    name: string;
    role: string;
    phone: string | null;
    email: string | null;
    area: string | null;
  }>("SELECT id, carrier_id, name, role, phone, email, area FROM carrier_contacts WHERE active ORDER BY name");
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    directoryId: r.directory_id,
    directoryPhone: r.directory_phone,
    claimsEmail: r.claims_email,
    claimsPhone: r.claims_phone,
    claimsPhoneNote: r.claims_phone_note,
    documentationEmail: r.documentation_email,
    supplementEmail: r.supplement_email,
    claimsUrl: r.claims_url,
    localOffice: r.local_office,
    notes: r.notes,
    favorite: r.favorite,
    contacts: contacts
      .filter((c) => c.carrier_id === r.id)
      .map((c) => ({ id: c.id, name: c.name, role: c.role, phone: c.phone, email: c.email, area: c.area })),
  }));
}

/** Star a directory carrier (or un-star it) for the company. */
export async function starCarrier(tx: TenantTx, directoryId: string, on: boolean): Promise<string | null> {
  const id = await companyCarrierFor(tx, directoryId);
  if (!id) return "That carrier wasn't found.";
  await tx.query("UPDATE insurance_carriers SET favorite = $2 WHERE id = $1", [id, on]);
  return null;
}
