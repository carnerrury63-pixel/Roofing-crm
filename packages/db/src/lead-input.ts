import { normalizeUsPhone } from "./crew.js";
import type { NewLead } from "./jobs.js";

export type LeadFields = Record<
  "name" | "phone" | "email" | "street" | "city" | "state" | "zip" | "track" | "source" | "locale" | "rep",
  string
>;

export type LeadParse = { ok: true; lead: NewLead } | { ok: false; errors: Partial<Record<keyof LeadFields, string>> };

const clean = (v: string | undefined, max: number) => (v ?? "").trim().replace(/\s+/g, " ").slice(0, max);

/** Checks the New lead form and turns it into a lead. Every message says what to fix. */
export function parseLeadForm(raw: Partial<LeadFields>, options: { repIds: readonly string[] }): LeadParse {
  const errors: Partial<Record<keyof LeadFields, string>> = {};
  const name = clean(raw.name, 120);
  const street = clean(raw.street, 160);
  const city = clean(raw.city, 80);
  const state = clean(raw.state, 20).toUpperCase();
  const zip = clean(raw.zip, 10);
  const email = clean(raw.email, 320).toLowerCase();
  const phoneRaw = clean(raw.phone, 30);
  const track = raw.track === "insurance" ? "insurance" : raw.track === "retail" ? "retail" : null;
  const locale = raw.locale === "es" ? "es" : "en";
  const source = clean(raw.source, 60) || "manual";
  const rep = clean(raw.rep, 40);

  if (!name) errors.name = "Add the homeowner's name.";
  if (!street) errors.street = "Add the street address.";
  if (!city) errors.city = "Add the city.";
  if (!/^[A-Z]{2}$/.test(state)) errors.state = "Use the two-letter state, like TN.";
  if (!/^\d{5}$/.test(zip)) errors.zip = "Use the 5-digit ZIP code.";
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) errors.email = "That email doesn't look right.";
  const phone = phoneRaw ? normalizeUsPhone(phoneRaw) : null;
  if (phoneRaw && phone === null) errors.phone = "Use a 10-digit US phone number.";
  if (track === null) errors.track = "Pick Retail or Insurance.";
  if (rep && !options.repIds.includes(rep)) errors.rep = "Pick a salesperson from the list.";

  if (Object.keys(errors).length > 0 || track === null) return { ok: false, errors };
  return {
    ok: true,
    lead: {
      customer: { name, locale, ...(email ? { email } : {}), ...(phone ? { phone } : {}) },
      property: { street, city, state, zip },
      track,
      source,
      ...(rep ? { salesRepId: rep } : {}),
    },
  };
}
