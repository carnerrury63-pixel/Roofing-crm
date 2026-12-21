import type { TenantTx } from "./tenant-db.js";

/**
 * What a company says in its presentation. Everything has a plain default, so a new company
 * can present on day one; setup lets them replace any of it with their own words.
 */
export type PresentationContent = {
  welcomeTitle: string;
  welcomeText: string;
  whyTitle: string;
  whyPoints: { title: string; body: string }[];
  promise: string;
  /** Per shingle option key: a short line and up to 6 highlights. */
  optionDetails: Record<string, { subtitle: string; highlights: string[] }>;
  /** Which option is marked "Recommended" (an option key), or "" for none. */
  recommendedOption: string;
  optionsNote: string;
  /** False hides the financing page and the finance prices. */
  financeOffered: boolean;
  financeLender: string;
  /** Example APR for the estimate, as a fraction (0.0999 = 9.99%). */
  financeExampleApr: number;
  financeTermsMonths: number[];
  financeDisclosure: string;
  process: { title: string; body: string }[];
  workmanshipYears: number;
  workmanshipText: string;
  manufacturerText: string;
};

export const DEFAULT_PRESENTATION: PresentationContent = {
  welcomeTitle: "Thank you for having us",
  welcomeText:
    "Today we'll walk through what we found on your roof, how a roof system protects your home, and clear, upfront pricing for your options. No pressure, just the facts so you can decide.",
  whyTitle: "Why homeowners choose us",
  whyPoints: [
    {
      title: "Locally owned",
      body: "We live and work in the communities we serve, and we're here after the job is done.",
    },
    {
      title: "Manufacturer-backed materials",
      body: "Your shingles carry the manufacturer's own warranty, on top of ours for the installation.",
    },
    { title: "Written workmanship warranty", body: "We cover our installation workmanship in writing." },
    {
      title: "Clear, upfront pricing",
      body: "You'll see your price built for your roof, right here. No mystery numbers.",
    },
    {
      title: "A full system, not just shingles",
      body: "Underlayment, ice and water protection, flashing and ventilation are planned together, because that's how a roof keeps water out.",
    },
  ],
  promise:
    "We'll show you what we found, explain your options in plain language, and give you a price you can see and understand. The decision is yours.",
  optionDetails: {},
  recommendedOption: "",
  optionsNote: "Full warranty terms are in the manufacturer's warranty documents.",
  financeOffered: true,
  financeLender: "our financing partner",
  financeExampleApr: 0.0999,
  financeTermsMonths: [60, 120, 180],
  financeDisclosure:
    "Estimate only, subject to credit approval. Payments are a simple fixed-rate estimate on the amount financed using the example rate and term shown. Your actual rate, term and payment are set by the lender. This is not a loan offer.",
  process: [
    {
      title: "Signing and scheduling",
      body: "We review the agreement together, answer every question, and you pick your install date.",
    },
    {
      title: "Material delivery",
      body: "Materials are delivered and placed to protect your driveway and landscaping.",
    },
    {
      title: "Install day",
      body: "Old roof off, decking checked and repaired as needed, then underlayment, ice and water shield, flashing, vents and shingles.",
    },
    {
      title: "Cleanup and magnet sweep",
      body: "We haul away the debris and run a magnetic sweeper over the yard and driveway.",
    },
    { title: "Final walkthrough", body: "We walk the job with you and make sure you're happy before we call it done." },
  ],
  workmanshipYears: 5,
  workmanshipText:
    "If something isn't right with how your roof was installed, call your rep or our office and we'll make it right.",
  manufacturerText: "The manufacturer stands behind the materials. We stand behind the installation.",
};

/** Product highlights for the two sample options (from the original CRM's slideshow). */
export const SAMPLE_OPTION_DETAILS: PresentationContent["optionDetails"] = {
  highlander: {
    subtitle: "Malarkey's most economical architectural shingle",
    highlights: [
      "NEX® polymer-modified (rubberized) asphalt",
      "Limited lifetime shingle warranty, 10-year non-prorated period",
      "110 mph wind warranty (15 years)",
      "Class A fire rating",
    ],
  },
  vista: {
    subtitle: "Malarkey's most popular shingle",
    highlights: [
      "Class 4 hail impact rating (UL 2218)",
      "Limited lifetime shingle warranty, 15-year non-prorated period",
      "130 mph enhanced wind warranty with a complete Malarkey system (15 years)",
      "Class A fire rating · NEX® rubberized asphalt",
    ],
  },
};

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** The division's saved wording over the defaults. Anything missing or malformed falls back. */
export function mergePresentation(saved: unknown): PresentationContent {
  const s = isObject(saved) ? saved : {};
  const text = (k: keyof PresentationContent) =>
    typeof s[k] === "string" && (s[k] as string).trim() !== "" ? (s[k] as string) : (DEFAULT_PRESENTATION[k] as string);
  const list = (k: "whyPoints" | "process") =>
    Array.isArray(s[k]) &&
    (s[k] as unknown[]).every((p) => isObject(p) && typeof p.title === "string" && typeof p.body === "string") &&
    (s[k] as unknown[]).length > 0
      ? (s[k] as { title: string; body: string }[])
      : DEFAULT_PRESENTATION[k];
  const terms =
    Array.isArray(s.financeTermsMonths) &&
    s.financeTermsMonths.length > 0 &&
    s.financeTermsMonths.every((t) => Number.isInteger(t) && t > 0 && t <= 360)
      ? (s.financeTermsMonths as number[])
      : DEFAULT_PRESENTATION.financeTermsMonths;
  const apr =
    typeof s.financeExampleApr === "number" && s.financeExampleApr >= 0 && s.financeExampleApr < 0.4
      ? s.financeExampleApr
      : DEFAULT_PRESENTATION.financeExampleApr;
  const years =
    typeof s.workmanshipYears === "number" && Number.isInteger(s.workmanshipYears) && s.workmanshipYears >= 0
      ? s.workmanshipYears
      : DEFAULT_PRESENTATION.workmanshipYears;
  const details: PresentationContent["optionDetails"] = {};
  if (isObject(s.optionDetails)) {
    for (const [key, d] of Object.entries(s.optionDetails)) {
      if (isObject(d) && typeof d.subtitle === "string" && Array.isArray(d.highlights)) {
        details[key] = {
          subtitle: d.subtitle,
          highlights: d.highlights.filter((h): h is string => typeof h === "string").slice(0, 6),
        };
      }
    }
  }
  return {
    welcomeTitle: text("welcomeTitle"),
    welcomeText: text("welcomeText"),
    whyTitle: text("whyTitle"),
    whyPoints: list("whyPoints"),
    promise: text("promise"),
    optionDetails: details,
    recommendedOption: typeof s.recommendedOption === "string" ? s.recommendedOption : "",
    optionsNote: text("optionsNote"),
    financeOffered: typeof s.financeOffered === "boolean" ? s.financeOffered : true,
    financeLender: text("financeLender"),
    financeExampleApr: apr,
    financeTermsMonths: terms,
    financeDisclosure: text("financeDisclosure"),
    process: list("process"),
    workmanshipYears: years,
    workmanshipText: text("workmanshipText"),
    manufacturerText: text("manufacturerText"),
  };
}

export async function getPresentationContent(tx: TenantTx): Promise<PresentationContent> {
  const row = await tx.one<{ content: unknown }>("SELECT content FROM presentation_content");
  return mergePresentation(row?.content ?? null);
}

export async function savePresentationContent(
  tx: TenantTx,
  content: Partial<PresentationContent>,
  actorUserId?: string,
): Promise<PresentationContent> {
  const current = await getPresentationContent(tx);
  const merged = mergePresentation({ ...current, ...content });
  await tx.query(
    `INSERT INTO presentation_content (content, updated_by) VALUES ($1, $2)
     ON CONFLICT (tenant_id, division) DO UPDATE SET content = EXCLUDED.content, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [JSON.stringify(merged), actorUserId ?? null],
  );
  return merged;
}

/** Fixed-rate monthly payment, rounded up to the dollar, in cents. An estimate, never an offer. */
export function monthlyPaymentCents(principalCents: number, apr: number, months: number): number {
  if (principalCents <= 0 || months <= 0) return 0;
  const raw =
    apr <= 0 ? principalCents / months : (principalCents * (apr / 12)) / (1 - Math.pow(1 + apr / 12, -months));
  return Math.ceil(raw / 100) * 100;
}
