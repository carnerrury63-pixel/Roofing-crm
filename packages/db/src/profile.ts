import { normalizeUsPhone } from "./crew.js";
import type { TenantTx } from "./tenant-db.js";

/** What a company tells us about itself during setup. Shared by all its divisions. */
export type CompanyProfile = {
  phone: string;
  email: string;
  website: string;
  street: string;
  city: string;
  state: string;
  zip: string;
  foundedYear: number | null;
  serviceAreas: string;
  licenses: string;
  certifications: string;
  manufacturers: string[];
  story: { answers: Record<string, string>; page1: string; page2: string };
};

export const EMPTY_PROFILE: CompanyProfile = {
  phone: "",
  email: "",
  website: "",
  street: "",
  city: "",
  state: "",
  zip: "",
  foundedYear: null,
  serviceAreas: "",
  licenses: "",
  certifications: "",
  manufacturers: [],
  story: { answers: {}, page1: "", page2: "" },
};

export const MANUFACTURERS = [
  "GAF",
  "Owens Corning",
  "CertainTeed",
  "Malarkey",
  "Atlas",
  "IKO",
  "TAMKO",
  "DaVinci",
  "Decra",
] as const;

/** The questions that become the two-page company story. Short answers are fine. */
export const STORY_QUESTIONS = [
  { id: "start", question: "How did the company get started?", hint: "The moment or reason you went out on your own." },
  { id: "founder", question: "Who founded it, and what's their background?", hint: "Names, trade experience, family." },
  { id: "why", question: "Why roofing? What do you love about the work?", hint: "" },
  {
    id: "different",
    question: "What do you do that most roofers don't?",
    hint: "Process, materials, communication, cleanup…",
  },
  {
    id: "team",
    question: "Tell us about your team and crews.",
    hint: "Who's on the roof, how long they've been with you.",
  },
  {
    id: "proud",
    question: "What job or moment are you most proud of?",
    hint: "A storm season, a family you helped, a tough roof.",
  },
  { id: "customers", question: "What do customers say about you most often?", hint: "In their words, if you can." },
  { id: "community", question: "How are you involved in your community?", hint: "Teams, churches, charities, events." },
  { id: "promise", question: "What do you promise every homeowner?", hint: "One or two sentences." },
] as const;
export type StoryQuestionId = (typeof STORY_QUESTIONS)[number]["id"];

const clip = (s: unknown, max: number) => (typeof s === "string" ? s.trim().replace(/\s+/g, " ").slice(0, max) : "");
const paragraph = (s: unknown, max = 1500) =>
  typeof s === "string"
    ? s
        .replace(/\r\n/g, "\n")
        .replace(/[ \t]+/g, " ")
        .trim()
        .slice(0, max)
    : "";

function sentence(text: string): string {
  const t = text.trim();
  if (!t) return "";
  const capped = t.charAt(0).toUpperCase() + t.slice(1);
  return /[.!?…"”]$/.test(capped) ? capped : `${capped}.`;
}

/** "after a hailstorm…" reads as "It all started after a hailstorm…"; full sentences stay as written. */
function startSentence(text: string): string {
  const t = text.trim();
  if (/^(after|when|in|back|because|with|during|on|out of|from|right after)\b/i.test(t)) {
    return sentence(`It all started ${t.charAt(0).toLowerCase()}${t.slice(1)}`);
  }
  return sentence(t);
}

/**
 * Turns the story answers into two pages of plain prose. Page 1: who we are and why.
 * Page 2: how we work and what we promise. The company edits the result freely.
 */
export function composeStory(
  answers: Partial<Record<StoryQuestionId, string>>,
  facts: { companyName: string; foundedYear: number | null; serviceAreas: string; thisYear: number },
): { page1: string; page2: string } {
  const a = (id: StoryQuestionId) => sentence(answers[id] ?? "");
  const years = facts.foundedYear ? facts.thisYear - facts.foundedYear : null;
  const opener = facts.foundedYear
    ? `${facts.companyName} has been putting roofs over families since ${facts.foundedYear}${years && years > 1 ? `, ${years} years and counting` : ""}.`
    : `${facts.companyName} is a local roofing company built around doing the job right.`;
  const areas = facts.serviceAreas ? `Today we serve ${facts.serviceAreas}.` : "";
  const page1 = [[opener, startSentence(answers.start ?? "")].filter(Boolean).join(" "), a("founder"), a("why"), areas]
    .filter(Boolean)
    .join("\n\n");
  const quote = (answers.customers ?? "").trim();
  const page2 = [
    a("different"),
    a("team"),
    a("proud"),
    quote ? `Ask our customers and you'll hear it: ${quote.replace(/^["“]|["”]$/g, "").replace(/[.]$/, "")}.` : "",
    a("community"),
    answers.promise
      ? `Our promise to you: ${(answers.promise ?? "")
          .trim()
          .replace(/^./, (c) => c.toLowerCase())
          .replace(/[.]?$/, ".")}`
      : "",
  ]
    .filter(Boolean)
    .join("\n\n");
  return { page1, page2 };
}

function parseProfile(raw: unknown): CompanyProfile {
  const r = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
  const story = typeof r.story === "object" && r.story !== null ? (r.story as Record<string, unknown>) : {};
  const answers: Record<string, string> = {};
  if (typeof story.answers === "object" && story.answers !== null) {
    for (const q of STORY_QUESTIONS) {
      const v = (story.answers as Record<string, unknown>)[q.id];
      if (typeof v === "string") answers[q.id] = v;
    }
  }
  return {
    phone: clip(r.phone, 20),
    email: clip(r.email, 320),
    website: clip(r.website, 200),
    street: clip(r.street, 160),
    city: clip(r.city, 80),
    state: clip(r.state, 2),
    zip: clip(r.zip, 5),
    foundedYear: typeof r.foundedYear === "number" && Number.isInteger(r.foundedYear) ? r.foundedYear : null,
    serviceAreas: clip(r.serviceAreas, 300),
    licenses: clip(r.licenses, 300),
    certifications: clip(r.certifications, 300),
    manufacturers: Array.isArray(r.manufacturers)
      ? r.manufacturers
          .filter((m): m is string => typeof m === "string")
          .map((m) => clip(m, 60))
          .slice(0, 10)
      : [],
    story: { answers, page1: paragraph(story.page1, 4000), page2: paragraph(story.page2, 4000) },
  };
}

export async function getProfile(
  tx: TenantTx,
): Promise<CompanyProfile & { companyName: string; primaryColor: string; secondaryColor: string; hasLogo: boolean }> {
  const row = await tx.one<{
    profile: unknown;
    company_name: string;
    primary_color: string;
    secondary_color: string;
    has_logo: boolean;
  }>("SELECT profile, company_name, primary_color, secondary_color, logo IS NOT NULL AS has_logo FROM tenant_settings");
  return {
    ...parseProfile(row?.profile ?? {}),
    companyName: row?.company_name ?? "",
    primaryColor: row?.primary_color ?? "#2563EB",
    secondaryColor: row?.secondary_color ?? "#1E293B",
    hasLogo: row?.has_logo ?? false,
  };
}

export type CompanyFields = {
  companyName: string;
  phone: string;
  email: string;
  website: string;
  street: string;
  city: string;
  state: string;
  zip: string;
  foundedYear: string;
  serviceAreas: string;
  licenses: string;
  primaryColor: string;
  secondaryColor: string;
};

/** Saves the Company step. Returns a message per field that needs fixing. */
export async function saveCompany(
  tx: TenantTx,
  input: CompanyFields,
  options: { thisYear: number; actorUserId?: string },
): Promise<Partial<Record<keyof CompanyFields, string>>> {
  const errors: Partial<Record<keyof CompanyFields, string>> = {};
  const name = clip(input.companyName, 80);
  if (!name) errors.companyName = "Add your company name.";
  const phoneRaw = clip(input.phone, 30);
  const phone = phoneRaw ? normalizeUsPhone(phoneRaw) : "";
  if (phoneRaw && phone === null) errors.phone = "Use a 10-digit US phone number.";
  const email = clip(input.email, 320).toLowerCase();
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) errors.email = "That email doesn't look right.";
  let website = clip(input.website, 200);
  if (website && !/^https?:\/\//i.test(website)) website = `https://${website}`;
  if (website && !/^https?:\/\/[^\s/.]+\.[^\s]+$/i.test(website)) errors.website = "That website doesn't look right.";
  const state = clip(input.state, 20).toUpperCase();
  if (state && !/^[A-Z]{2}$/.test(state)) errors.state = "Use the two-letter state, like TN.";
  const zip = clip(input.zip, 10);
  if (zip && !/^\d{5}$/.test(zip)) errors.zip = "Use the 5-digit ZIP code.";
  const yearText = clip(input.foundedYear, 4);
  const year = yearText ? Number(yearText) : null;
  if (yearText && (year === null || !Number.isInteger(year) || year < 1850 || year > options.thisYear)) {
    errors.foundedYear = "Enter the year you started, like 2008.";
  }
  for (const k of ["primaryColor", "secondaryColor"] as const) {
    if (!/^#[0-9A-Fa-f]{6}$/.test(input[k])) errors[k] = "Pick a color.";
  }
  if (Object.keys(errors).length > 0) return errors;

  const current = await getProfile(tx);
  const profile: CompanyProfile = {
    ...parseProfile(current),
    phone: phone ?? "",
    email,
    website,
    street: clip(input.street, 160),
    city: clip(input.city, 80),
    state,
    zip,
    foundedYear: year,
    serviceAreas: clip(input.serviceAreas, 300),
    licenses: clip(input.licenses, 300),
  };
  await tx.query(
    `UPDATE tenant_settings SET company_name = $1, primary_color = $2, secondary_color = $3, profile = $4,
            is_sample = false, updated_at = now()`,
    [name, input.primaryColor.toUpperCase(), input.secondaryColor.toUpperCase(), JSON.stringify(profile)],
  );
  await markStep(tx, "company", options.actorUserId);
  return {};
}

/** Saves the story answers and the two pages (written by the company, or composed from answers). */
export async function saveStory(
  tx: TenantTx,
  input: { answers: Record<string, string>; page1: string; page2: string },
  actorUserId?: string,
): Promise<void> {
  const current = await getProfile(tx);
  const answers: Record<string, string> = {};
  for (const q of STORY_QUESTIONS) answers[q.id] = paragraph(input.answers[q.id], 1500);
  const profile = {
    ...parseProfile(current),
    story: { answers, page1: paragraph(input.page1, 4000), page2: paragraph(input.page2, 4000) },
  };
  await tx.query("UPDATE tenant_settings SET profile = $1, updated_at = now()", [JSON.stringify(profile)]);
  if (profile.story.page1) await markStep(tx, "story", actorUserId);
}

export async function saveProducts(
  tx: TenantTx,
  input: { manufacturers: string[]; certifications: string },
): Promise<void> {
  const current = await getProfile(tx);
  const known = new Set<string>(MANUFACTURERS);
  const manufacturers = [...new Set(input.manufacturers.map((m) => clip(m, 60)).filter(Boolean))].filter(
    (m) => known.has(m) || m.length > 1,
  );
  const profile = {
    ...parseProfile(current),
    manufacturers: manufacturers.slice(0, 10),
    certifications: clip(input.certifications, 300),
  };
  await tx.query("UPDATE tenant_settings SET profile = $1, updated_at = now()", [JSON.stringify(profile)]);
}

// ---------- Logo ----------

export const LOGO_MAX_BYTES = 512 * 1024;

/** Detects the image type from its first bytes, so a renamed file can't pass as an image. */
export function sniffImage(bytes: Uint8Array): "image/png" | "image/jpeg" | "image/webp" | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47)
    return "image/png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (
    bytes.length >= 12 &&
    String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
    String.fromCharCode(...bytes.slice(8, 12)) === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

export async function saveLogo(tx: TenantTx, bytes: Uint8Array): Promise<string | null> {
  if (bytes.length === 0) return "Choose an image file.";
  if (bytes.length > LOGO_MAX_BYTES) return "The logo must be under 512 KB. A PNG about 600 pixels wide is plenty.";
  const type = sniffImage(bytes);
  if (type === null) return "Use a PNG, JPEG or WebP image.";
  await tx.query("UPDATE tenant_settings SET logo = $1, logo_type = $2, logo_updated_at = now(), updated_at = now()", [
    Buffer.from(bytes),
    type,
  ]);
  return null;
}

export async function removeLogo(tx: TenantTx): Promise<void> {
  await tx.query("UPDATE tenant_settings SET logo = NULL, logo_type = NULL, logo_updated_at = now()");
}

// ---------- Progress ----------

export async function markStep(tx: TenantTx, step: string, actorUserId?: string): Promise<void> {
  await tx.query(
    `INSERT INTO onboarding_steps (step, done_by) VALUES ($1, $2)
     ON CONFLICT (tenant_id, division, step) DO UPDATE SET done_at = now(), done_by = EXCLUDED.done_by`,
    [step, actorUserId ?? null],
  );
}

export type SetupStep = { key: string; label: string; href: string; done: boolean; detail: string };

/** The setup checklist: what's done and what's left, worked out from the data itself. */
export async function setupStatus(tx: TenantTx): Promise<SetupStep[]> {
  const row = await tx.one<{
    marked: string[];
    options: number;
    lists: number;
    reps: number;
    calendar: boolean;
    people: number;
    has_logo: boolean;
    company: string;
    story: string;
    manufacturers: number;
  }>(
    `SELECT array(SELECT step FROM onboarding_steps) AS marked,
            (SELECT count(*)::int FROM shingle_options WHERE active) AS options,
            (SELECT count(*)::int FROM price_lists WHERE effective_to >= (now() AT TIME ZONE (SELECT time_zone FROM tenant_settings))::date) AS lists,
            (SELECT count(*)::int FROM supplier_reps WHERE active) AS reps,
            EXISTS (SELECT 1 FROM install_calendar) AS calendar,
            (SELECT count(*)::int FROM memberships WHERE status <> 'disabled' AND role <> 'crew') AS people,
            s.logo IS NOT NULL AS has_logo, s.company_name AS company,
            COALESCE(s.profile #>> '{story,page1}', '') AS story,
            COALESCE(jsonb_array_length(s.profile -> 'manufacturers'), 0) AS manufacturers
       FROM tenant_settings s`,
  );
  if (row === null) throw new Error("Company settings are missing.");
  const marked = new Set(row.marked);
  const r = row;
  return [
    {
      key: "company",
      label: "Company details and logo",
      href: "/onboarding/company",
      done: marked.has("company"),
      detail: marked.has("company")
        ? `${r.company}${r.has_logo ? " · logo added" : " · no logo yet"}`
        : "Name, contact, colors, logo",
    },
    {
      key: "story",
      label: "Your company story",
      href: "/onboarding/story",
      done: r.story !== "",
      detail: r.story ? "Two pages, shown in the presentation" : "A few questions, turned into two pages",
    },
    {
      key: "products",
      label: "Manufacturers and products",
      href: "/onboarding/products",
      done: marked.has("products"),
      detail:
        r.manufacturers > 0
          ? `${r.manufacturers} manufacturer${r.manufacturers === 1 ? "" : "s"}`
          : "What you install, and what to say about it",
    },
    {
      key: "warranty",
      label: "Warranty",
      href: "/onboarding/warranty",
      done: marked.has("warranty"),
      detail: "Your workmanship warranty",
    },
    {
      key: "financing",
      label: "Financing",
      href: "/onboarding/financing",
      done: marked.has("financing"),
      detail: "Lender, terms and example rate",
    },
    {
      key: "pricing",
      label: "Price list and shingle options",
      href: "/settings/pricing",
      done: r.options > 0 && r.lists > 0,
      detail: r.options > 0 ? `${r.options} options` : "Load your supplier's price list",
    },
    {
      key: "reps",
      label: "Supplier reps",
      href: "/settings/pricing#reps",
      done: r.reps > 0,
      detail: r.reps > 0 ? `${r.reps} rep${r.reps === 1 ? "" : "s"}` : "Who gets your purchase orders",
    },
    {
      key: "calendar",
      label: "Install calendar",
      href: "/calendar",
      done: r.calendar,
      detail: "Work days and installs per day",
    },
    {
      key: "team",
      label: "Your team",
      href: "/onboarding/team",
      done: marked.has("team") || r.people > 1,
      detail: r.people > 1 ? `${r.people} people` : "Names, titles and phone numbers",
    },
  ];
}
