/**
 * Re-Roof job stages and the gates between them, for retail cash and insurance jobs.
 * Pure rules: the database layer loads a job snapshot, asks canMove, and only then writes.
 */

export type Track = "retail" | "insurance";

export type Stage =
  | "lead"
  | "needs_measurement"
  | "measured"
  | "presented"
  | "sold" // contract signed; job number assigned here
  | "claim_filed"
  | "adjuster_meeting"
  | "scope_received"
  | "supplement"
  | "ready" // gates met, waiting on install date
  | "scheduled"
  | "in_progress"
  | "complete"
  | "invoiced"
  | "depreciation_release"
  | "closed"
  | "lost";

export const STAGE_LABELS: Record<Stage, string> = {
  lead: "New lead",
  needs_measurement: "Needs measurement",
  measured: "Measured",
  presented: "Presented",
  sold: "Sold",
  claim_filed: "Claim filed",
  adjuster_meeting: "Adjuster meeting",
  scope_received: "Scope received",
  supplement: "Supplement",
  ready: "Ready to schedule",
  scheduled: "Scheduled",
  in_progress: "In progress",
  complete: "Complete",
  invoiced: "Invoiced",
  depreciation_release: "Depreciation release",
  closed: "Closed",
  lost: "Lost",
};

/** Restoration (put-back) says the same steps in estimating words. */
export const RESTORATION_STAGE_LABELS: Partial<Record<Stage, string>> = {
  needs_measurement: "Needs estimate",
  measured: "Estimating",
  presented: "Estimate sent",
  sold: "Authorized",
  in_progress: "Work in progress",
  complete: "Work complete",
};

/** The stage names for a division. */
export function stageLabelsFor(division: string | null | undefined): Record<Stage, string> {
  return division === "restoration" ? { ...STAGE_LABELS, ...RESTORATION_STAGE_LABELS } : STAGE_LABELS;
}

/** The milestones jobs roll up into on the pipeline. */
export type Milestone = "lead" | "prospect" | "approved" | "completed" | "invoiced" | "closed" | "cancelled";

export const MILESTONES: readonly Milestone[] = [
  "lead",
  "prospect",
  "approved",
  "completed",
  "invoiced",
  "closed",
  "cancelled",
];

export const MILESTONE_LABELS: Record<Milestone, string> = {
  lead: "Lead",
  prospect: "Prospect",
  approved: "Approved",
  completed: "Completed",
  invoiced: "Invoiced",
  closed: "Closed",
  cancelled: "Cancelled",
};

const MILESTONE_OF: Record<Stage, Milestone> = {
  lead: "lead",
  needs_measurement: "lead",
  measured: "prospect",
  presented: "prospect",
  sold: "approved",
  claim_filed: "approved",
  adjuster_meeting: "approved",
  scope_received: "approved",
  supplement: "approved",
  ready: "approved",
  scheduled: "approved",
  in_progress: "approved",
  complete: "completed",
  invoiced: "invoiced",
  depreciation_release: "invoiced",
  closed: "closed",
  lost: "cancelled",
};

export function milestoneOf(stage: Stage): Milestone {
  return MILESTONE_OF[stage];
}

/**
 * A contractor's own status, shown under a system stage (for example "Follow-up" under Presented).
 * Statuses and their checklists organize work; they never replace or weaken a stage's gate.
 */
export type CustomStatus = { key: string; label: string; stage: Stage; checklist: string[] };

export function validateCustomStatuses(statuses: readonly CustomStatus[]): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const s of statuses) {
    if (!/^[a-z0-9-]{1,40}$/.test(s.key)) problems.push(`"${s.key}" needs lowercase letters, numbers or dashes.`);
    if (seen.has(s.key)) problems.push(`Two statuses use "${s.key}".`);
    seen.add(s.key);
    if (s.label.trim() === "") problems.push(`Status "${s.key}" needs a name.`);
    if (!(s.stage in STAGE_LABELS)) problems.push(`Status "${s.label}" is under an unknown stage.`);
    if (s.checklist.some((item) => item.trim() === ""))
      problems.push(`Status "${s.label}" has an empty checklist item.`);
  }
  return problems;
}

/** Where each stage can go next. "lost" is reachable from any open stage. */
const NEXT: Record<Track, Partial<Record<Stage, Stage[]>>> = {
  retail: {
    lead: ["needs_measurement"],
    needs_measurement: ["measured"],
    measured: ["presented"],
    presented: ["sold", "measured"],
    sold: ["ready"],
    ready: ["scheduled"],
    scheduled: ["in_progress", "ready"],
    in_progress: ["complete"],
    complete: ["invoiced"],
    invoiced: ["closed"],
  },
  insurance: {
    lead: ["needs_measurement"],
    needs_measurement: ["measured"],
    measured: ["presented"],
    presented: ["sold", "measured"],
    sold: ["claim_filed"],
    claim_filed: ["adjuster_meeting", "scope_received"],
    adjuster_meeting: ["scope_received"],
    scope_received: ["supplement", "ready"],
    supplement: ["scope_received", "ready"],
    ready: ["scheduled"],
    scheduled: ["in_progress", "ready"],
    in_progress: ["complete"],
    complete: ["invoiced"],
    invoiced: ["depreciation_release", "closed"],
    depreciation_release: ["closed"],
  },
};

const CLOSED: ReadonlySet<Stage> = new Set(["closed", "lost"]);

/** Everything the gates look at. Money in cents, dates as YYYY-MM-DD in the contractor's time zone. */
export type JobSnapshot = {
  track: Track;
  stage: Stage;
  /**
   * Restoration put-back jobs move on rooms scanned, the estimate, a signed work authorization and
   * the work schedule instead of a roof measurement, shingle options and one install date.
   */
  division?: "roofing" | "restoration";
  roomsScanned?: number;
  estimatePriced?: boolean;
  workDaysScheduled?: number;
  hasMeasurement: boolean;
  measurementChecked: boolean; // the office check is done
  hasQuote: boolean;
  contractSigned: boolean;
  signedOn: string | null;
  selectedOptionKey: string | null;
  colorsChosen: boolean; // shingle (and matching accessory) colors picked, needed for the PO
  priceCents: number | null;
  depositVerifiedCents: number;
  crewAssigned: boolean;
  supplierAssigned: boolean;
  installDate: string | null;
  // insurance
  cancellationWindowEndsOn: string | null; // computed from the state's rule
  fundingConfirmed: boolean;
  deductibleCollectedOrScheduled: boolean;
  mustHaveSupplementsSent: boolean;
  /** Install checklist items the crew checked off, and how many are on the company's list. */
  crewStepsDone?: number;
  crewStepsTotal?: number;
  /** Money received, not voided, in cents. */
  paidCents?: number;
  /** Insurance: the carrier and claim number are entered. */
  claimEntered?: boolean;
};

/** Install steps on the crew app: tear-off, dry-in, shingles, flashing, cleanup, final walk. */
export const CREW_STEP_COUNT = 6;

/** What's still owed on the contract, never below zero. */
export function balanceCents(job: Pick<JobSnapshot, "priceCents" | "paidCents">): number {
  return Math.max(0, (job.priceCents ?? 0) - (job.paidCents ?? 0));
}

export type GateSettings = {
  depositRate: number;
  /** Insurance production gate: warn only until the contractor turns blocking on. */
  insuranceGateBlocking: boolean;
};

export type MoveCheck = { ok: boolean; problems: string[]; warnings: string[] };

export function nextStages(job: Pick<JobSnapshot, "track" | "stage">): Stage[] {
  if (CLOSED.has(job.stage)) return [];
  return [...(NEXT[job.track][job.stage] ?? []), "lost"];
}

/** 700590 to "$7,005.90". */
export function formatDollars(cents: number): string {
  return (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
}

/** Rounded to the whole dollar, the same way the quote shows the deposit. */
export function requiredDepositCents(
  job: Pick<JobSnapshot, "priceCents">,
  settings: Pick<GateSettings, "depositRate">,
): number {
  return job.priceCents === null ? Infinity : Math.round((job.priceCents * settings.depositRate) / 100) * 100;
}

/** The insurance production gate: five items, each in plain words when missing. */
export function insuranceGateProblems(job: JobSnapshot, today: string): string[] {
  const problems: string[] = [];
  if (!job.contractSigned) problems.push("Enter the date the contract was signed.");
  else if (job.cancellationWindowEndsOn === null || today <= job.cancellationWindowEndsOn) {
    problems.push(
      job.cancellationWindowEndsOn
        ? `The cancellation window is open until ${job.cancellationWindowEndsOn}.`
        : "The cancellation window isn't set for this state.",
    );
  }
  if (!job.fundingConfirmed) problems.push("Funding isn't confirmed.");
  if (!job.deductibleCollectedOrScheduled) problems.push("The deductible isn't collected or scheduled (never waived).");
  if (!job.mustHaveSupplementsSent) problems.push("Must-have supplements haven't been sent.");
  if (!job.colorsChosen) problems.push("Selections aren't made.");
  return problems;
}

/**
 * Checks whether a job may move to a stage. Problems block the move; warnings are shown
 * but allowed (the insurance gate is a warning until the contractor makes it blocking).
 */
export function canMove(job: JobSnapshot, to: Stage, settings: GateSettings, today: string): MoveCheck {
  const problems: string[] = [];
  const warnings: string[] = [];
  if (!nextStages(job).includes(to)) {
    return {
      ok: false,
      problems: [`A job can't go from ${STAGE_LABELS[job.stage]} to ${STAGE_LABELS[to]}.`],
      warnings,
    };
  }
  // Going back a step (rain day, re-measure, more supplement work) never re-checks the way forward:
  // the job already got past those requirements once, by meeting them or by a manager's override.
  if (isBackward(job.stage, to)) return { ok: true, problems, warnings };
  if (job.division === "restoration") {
    switch (to) {
      case "measured":
        if ((job.roomsScanned ?? 0) === 0) problems.push("Scan at least one room with the scanner app first.");
        return { ok: problems.length === 0, problems, warnings };
      case "presented":
        if (!job.estimatePriced) problems.push("Pick the work in at least one scanned room so there's an estimate.");
        return { ok: problems.length === 0, problems, warnings };
      case "sold":
        if (!job.contractSigned) problems.push("Enter the date the homeowner signed the work authorization.");
        if (job.priceCents === null) problems.push("Enter the contract price with the work authorization.");
        return { ok: problems.length === 0, problems, warnings };
      case "scheduled":
        if ((job.workDaysScheduled ?? 0) === 0) problems.push("Add the work schedule first.");
        return { ok: problems.length === 0, problems, warnings };
      default:
        break; // claim, ready, complete, invoiced and closed work the same as roofing
    }
  }
  switch (to) {
    case "measured":
      if (!job.hasMeasurement) problems.push("Add the roof measurement first.");
      else if (!job.measurementChecked) problems.push("The office check of the measurement isn't done.");
      break;
    case "presented":
      if (!job.hasQuote) problems.push("Build the quote first.");
      break;
    case "sold":
      if (!job.contractSigned) problems.push("Enter the date the contract was signed.");
      if (job.selectedOptionKey === null) problems.push("Pick which shingle option the homeowner chose.");
      if (!job.colorsChosen) problems.push("Pick the shingle color so the order has the right item numbers.");
      break;
    case "ready":
      if (job.track === "retail") {
        const needed = requiredDepositCents(job, settings);
        if (job.depositVerifiedCents < needed) {
          problems.push(
            Number.isFinite(needed)
              ? `Record the ${Math.round(settings.depositRate * 100)}% deposit (${formatDollars(needed)}) under Payments first.`
              : "The job has no contract price.",
          );
        }
      } else {
        const gate = insuranceGateProblems(job, today);
        if (settings.insuranceGateBlocking) problems.push(...gate);
        else warnings.push(...gate);
      }
      break;
    case "scheduled":
      if (!job.crewAssigned) problems.push("Assign a crew.");
      if (!job.supplierAssigned) problems.push("Assign a supplier.");
      if (job.installDate === null) problems.push("Set the install date.");
      break;
    case "claim_filed":
      if (job.claimEntered === false) problems.push("Enter the carrier and claim number in the Claim section first.");
      break;
    case "complete": {
      // The office can finish a job the crew didn't check off on the app; it's flagged, not blocked.
      const done = job.crewStepsDone ?? 0;
      const total = job.crewStepsTotal ?? CREW_STEP_COUNT;
      if (done < total) {
        warnings.push(`The crew checked off ${done} of ${total} install steps on the app.`);
      }
      break;
    }
    case "invoiced":
      if (job.priceCents === null) problems.push("The job has no contract price to invoice.");
      break;
    case "closed": {
      const owed = balanceCents(job);
      if (owed > 0) problems.push(`${formatDollars(owed)} is still owed. Record the final payment first.`);
      const extra = (job.paidCents ?? 0) - (job.priceCents ?? 0);
      if (extra > 0)
        problems.push(`The homeowner paid ${formatDollars(extra)} more than the contract. Record the refund first.`);
      break;
    }
    default:
      break;
  }
  return { ok: problems.length === 0, problems, warnings };
}

/**
 * Steps a manager may push a job past when the usual requirement isn't met, with a written reason:
 * Ready without the full deposit, Claim filed before the claim details are in, Closed with a balance
 * still owed (a write-off). Steps the system needs data for (Sold needs the chosen option for the
 * order; Scheduled needs a crew and date) can't be overridden.
 */
export const OVERRIDABLE_STAGES: ReadonlySet<Stage> = new Set<Stage>(["ready", "claim_filed", "closed"]);
export const OVERRIDE_REASON_MIN = 10;

/** Why an override can't be used, in plain words; null when it may go ahead. */
export function overrideProblem(input: {
  allowed: boolean;
  to: Stage;
  reason: string;
  /** The steps this company lets people override (always within OVERRIDABLE_STAGES). */
  stages?: readonly Stage[];
}): string | null {
  if (!input.allowed) return "Your company doesn't let your role override steps.";
  const allowedHere = input.stages ? input.stages.includes(input.to) : true;
  if (!OVERRIDABLE_STAGES.has(input.to) || !allowedHere) return `${STAGE_LABELS[input.to]} can't be overridden.`;
  if (input.reason.trim().length < OVERRIDE_REASON_MIN) {
    return `Write the reason for the override (at least ${OVERRIDE_REASON_MIN} characters).`;
  }
  return null;
}

const STAGE_ORDER = Object.keys(STAGE_LABELS) as Stage[];

/** True when a move goes to an earlier step of the same job (never "lost"). */
export function isBackward(from: Stage, to: Stage): boolean {
  return to !== "lost" && STAGE_ORDER.indexOf(to) < STAGE_ORDER.indexOf(from);
}

/** Where an insurance job's money stands, split the way carriers and homeowners think about it. */
export type ClaimMoney = {
  /** Scope (replacement cost) plus approved supplements. */
  approvedCents: number;
  /** Actual cash value: approved minus held depreciation. */
  acvCents: number;
  /** What the carrier should send first: actual cash value minus the deductible. */
  firstCheckCents: number;
  depreciationCents: number;
  deductibleCents: number;
  /** Work in the contract beyond the claim (upgrades), which the homeowner pays. */
  upgradesCents: number;
  /** What the homeowner owes in all: the deductible plus upgrades. */
  homeownerShareCents: number;
  insurancePaidCents: number;
  homeownerPaidCents: number;
  /** First check still to come from the carrier. */
  firstCheckOutstandingCents: number;
  /** Held depreciation still to be released by the carrier. */
  depreciationOutstandingCents: number;
  homeownerOutstandingCents: number;
};

/**
 * The claim's money from what's on file. Insurance-check payments count toward the carrier
 * (first check, then depreciation); everything else is the homeowner's. Refunds come off the homeowner.
 */
export function claimMoney(input: {
  scopeCents: number;
  supplementsCents: number;
  depreciationCents: number;
  deductibleCents: number;
  contractCents: number;
  payments: { kind: string; amountCents: number }[];
}): ClaimMoney {
  const approved = input.scopeCents + input.supplementsCents;
  const acv = approved - input.depreciationCents;
  const firstCheck = Math.max(0, acv - input.deductibleCents);
  const upgrades = Math.max(0, input.contractCents - approved);
  const sum = (keep: (kind: string) => boolean) =>
    input.payments.filter((p) => keep(p.kind)).reduce((s, p) => s + p.amountCents, 0);
  const refunds = -sum((k) => k === "refund");
  // A refund returns money to whoever paid too much: first any carrier overpayment, then the homeowner.
  const carrierExpected = approved - input.deductibleCents;
  const carrierIn = sum((k) => k === "insurance");
  const backToCarrier = Math.min(refunds, Math.max(0, carrierIn - carrierExpected));
  const insurancePaid = carrierIn - backToCarrier;
  const homeownerPaid = sum((k) => k !== "insurance" && k !== "refund") - (refunds - backToCarrier);
  // The homeowner's share can't be more than what the carrier won't pay (a credit can make the contract smaller than the claim).
  const homeownerShare = Math.max(0, Math.min(input.deductibleCents + upgrades, input.contractCents - carrierExpected));
  // Nothing shows as still to come once the contract is paid in full.
  const balance = Math.max(0, input.contractCents - insurancePaid - homeownerPaid);
  return {
    approvedCents: approved,
    acvCents: acv,
    firstCheckCents: firstCheck,
    depreciationCents: input.depreciationCents,
    deductibleCents: input.deductibleCents,
    upgradesCents: upgrades,
    homeownerShareCents: homeownerShare,
    insurancePaidCents: insurancePaid,
    homeownerPaidCents: homeownerPaid,
    firstCheckOutstandingCents: Math.min(balance, Math.max(0, firstCheck - insurancePaid)),
    depreciationOutstandingCents: Math.min(
      balance,
      Math.max(0, input.depreciationCents - Math.max(0, insurancePaid - firstCheck)),
    ),
    homeownerOutstandingCents: Math.min(balance, Math.max(0, homeownerShare - homeownerPaid)),
  };
}

/**
 * Each company's own money and approval rules, set by the owner. The defaults are how the app
 * started: owners and managers override, approve under the floor, give credits and refunds; reps
 * may discount down to the profit floor; an overpayment needs confirming.
 */
export type ApprovalRules = {
  overrideRoles: string[];
  overridableStages: Stage[];
  repDiscount: "none" | "percent" | "floor";
  repDiscountMaxPct: number;
  belowFloorRoles: string[];
  creditRoles: string[];
  refundRoles: string[];
  overpayment: "confirm" | "block";
  /** Days a quote's prices hold before it has to be rebuilt; 0 = never expires. */
  quoteValidDays: number;
  /** Sold waits for the homeowner's signature on the agreement written up in the CRM. */
  requireAgreement: boolean;
};

export const APPROVAL_ROLES = ["owner", "manager", "office", "production", "sales"] as const;

export const DEFAULT_APPROVAL_RULES: ApprovalRules = {
  overrideRoles: ["owner", "manager"],
  overridableStages: ["ready", "claim_filed", "closed"],
  repDiscount: "floor",
  repDiscountMaxPct: 10,
  belowFloorRoles: ["owner", "manager"],
  creditRoles: ["owner", "manager"],
  refundRoles: ["owner", "manager"],
  overpayment: "confirm",
  quoteValidDays: 30,
  requireAgreement: false,
};

/** Cleans saved rules: unknown values dropped, the owner always kept (nobody can lock the owner out). */
export function normalizeApprovalRules(raw: Partial<ApprovalRules> | null | undefined): ApprovalRules {
  const r = { ...DEFAULT_APPROVAL_RULES, ...(raw ?? {}) };
  const roles = (list: unknown) => {
    const kept = (Array.isArray(list) ? list : []).filter((x): x is string =>
      (APPROVAL_ROLES as readonly string[]).includes(String(x)),
    );
    return [...new Set(["owner", ...kept])];
  };
  const pct = Number(r.repDiscountMaxPct);
  return {
    overrideRoles: roles(r.overrideRoles),
    overridableStages: (Array.isArray(r.overridableStages) ? r.overridableStages : []).filter((s) =>
      OVERRIDABLE_STAGES.has(s),
    ),
    repDiscount: r.repDiscount === "none" || r.repDiscount === "percent" ? r.repDiscount : "floor",
    repDiscountMaxPct: Number.isFinite(pct) ? Math.min(50, Math.max(0, Math.round(pct * 10) / 10)) : 10,
    belowFloorRoles: roles(r.belowFloorRoles),
    creditRoles: roles(r.creditRoles),
    refundRoles: roles(r.refundRoles),
    overpayment: r.overpayment === "block" ? "block" : "confirm",
    quoteValidDays: Number.isFinite(Number(r.quoteValidDays))
      ? Math.min(365, Math.max(0, Math.round(Number(r.quoteValidDays))))
      : 30,
    requireAgreement: r.requireAgreement === true,
  };
}

/** The last day a quote made on `madeOn` (YYYY-MM-DD, company time) can be sold at; null if it never expires. */
export function quoteGoodThrough(madeOn: string, validDays: number): string | null {
  if (validDays <= 0) return null;
  const d = new Date(`${madeOn.slice(0, 10)}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + validDays);
  return d.toISOString().slice(0, 10);
}

/**
 * How a company pays its salespeople. Rates are fractions (0.1 = 10%); a null rate means "use the
 * commission % under Pricing". Prices are always built with the Pricing %; this plan decides what
 * each rep is actually owed, frozen on the job at the sale.
 */
export type CommissionPlan = {
  /** Percent of the contract price, or percent of the gross profit (price minus job costs and override). */
  basis: "contract" | "profit";
  companyLeadRate: number | null;
  selfLeadRate: number | null;
  /** Per-salesperson rates, which win over the lead rates. */
  repRates: { userId: string; rate: number }[];
  /**
   * When commission may be paid: at the contract (sale), once a deposit is in, once the job is complete,
   * once it's paid in full (final check), or split: part at one point and the rest at a later one.
   */
  payOn: PayPoint | "split";
  /** For a split: what share is paid first (1 to 99) and when each part can be paid. */
  split: { firstPercent: number; firstOn: PayPoint; restOn: PayPoint };
  /** When the company pays commission, for the "next payday" estimate. */
  payday: Payday;
};

/** The point in a job where commission (or part of it) can be paid. */
export type PayPoint = "sold" | "deposit" | "completed" | "collected";
export const PAY_POINT_LABELS: Record<PayPoint, string> = {
  sold: "When the contract is signed",
  deposit: "Once the deposit is in",
  completed: "When the job is completed",
  collected: "When the final check is in (paid in full)",
};
const PAY_POINTS: readonly PayPoint[] = ["sold", "deposit", "completed", "collected"];
const PAY_ORDER: Record<PayPoint, number> = { sold: 0, deposit: 1, completed: 2, collected: 3 };

/** How often commission is paid; `anchor` is a payday (YYYY-MM-DD) for weekly and every-two-weeks. */
export type Payday = { every: "weekly" | "biweekly" | "semimonthly" | "monthly"; anchor: string };
export const PAYDAY_LABELS: Record<Payday["every"], string> = {
  weekly: "Every week",
  biweekly: "Every two weeks",
  semimonthly: "Twice a month (15th and last day)",
  monthly: "Once a month (last day)",
};

export const DEFAULT_COMMISSION_PLAN: CommissionPlan = {
  basis: "contract",
  companyLeadRate: null,
  selfLeadRate: null,
  repRates: [],
  payOn: "sold",
  split: { firstPercent: 50, firstOn: "sold", restOn: "completed" },
  payday: { every: "biweekly", anchor: "2027-01-08" },
};

const rate = (v: unknown): number | null => {
  const n = Number(v);
  return v === null || v === undefined || v === "" || !Number.isFinite(n)
    ? null
    : Math.min(0.5, Math.max(0, Math.round(n * 10000) / 10000));
};

export function normalizeCommissionPlan(raw: Partial<CommissionPlan> | null | undefined): CommissionPlan {
  const r = { ...DEFAULT_COMMISSION_PLAN, ...(raw ?? {}) };
  const seen = new Set<string>();
  const reps = (Array.isArray(r.repRates) ? r.repRates : [])
    .map((x) => ({ userId: String(x?.userId ?? ""), rate: rate(x?.rate) }))
    .filter((x): x is { userId: string; rate: number } => /^[0-9a-f-]{36}$/i.test(x.userId) && x.rate !== null)
    .filter((x) => (seen.has(x.userId) ? false : (seen.add(x.userId), true)));
  return {
    basis: r.basis === "profit" ? "profit" : "contract",
    companyLeadRate: rate(r.companyLeadRate),
    selfLeadRate: rate(r.selfLeadRate),
    repRates: reps,
    payOn: r.payOn === "split" || PAY_POINTS.includes(r.payOn as PayPoint) ? r.payOn : "sold",
    split: normalizeSplit(r.split),
    payday: normalizePayday(r.payday),
  };
}

function normalizeSplit(raw: unknown): CommissionPlan["split"] {
  const d = DEFAULT_COMMISSION_PLAN.split;
  const x = (raw ?? {}) as Partial<CommissionPlan["split"]>;
  const pct = Math.round(Number(x.firstPercent));
  let firstOn = PAY_POINTS.includes(x.firstOn as PayPoint) ? (x.firstOn as PayPoint) : d.firstOn;
  let restOn = PAY_POINTS.includes(x.restOn as PayPoint) ? (x.restOn as PayPoint) : d.restOn;
  // The rest can't come due before the first part.
  if (PAY_ORDER[restOn] < PAY_ORDER[firstOn]) [firstOn, restOn] = [restOn, firstOn];
  return { firstPercent: Number.isFinite(pct) ? Math.min(99, Math.max(1, pct)) : d.firstPercent, firstOn, restOn };
}

function normalizePayday(raw: unknown): Payday {
  const x = (raw ?? {}) as Partial<Payday>;
  const every =
    x.every === "weekly" || x.every === "semimonthly" || x.every === "monthly" || x.every === "biweekly"
      ? x.every
      : DEFAULT_COMMISSION_PLAN.payday.every;
  const anchor =
    typeof x.anchor === "string" && /^\d{4}-\d{2}-\d{2}$/.test(x.anchor)
      ? x.anchor
      : DEFAULT_COMMISSION_PLAN.payday.anchor;
  return { every, anchor };
}

const isoAdd = (iso: string, days: number) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const monthEnd = (iso: string) => {
  const d = new Date(`${iso.slice(0, 7)}-01T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + 1);
  d.setUTCDate(0);
  return d.toISOString().slice(0, 10);
};

/** The next payday on or after `today`. */
export function nextPayday(payday: Payday, today: string): string {
  if (payday.every === "monthly") return monthEnd(today);
  if (payday.every === "semimonthly") {
    const mid = `${today.slice(0, 7)}-15`;
    return today <= mid ? mid : monthEnd(today);
  }
  const step = payday.every === "weekly" ? 7 : 14;
  const diff = Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${payday.anchor}T12:00:00Z`)) / 86_400_000);
  const ahead = ((-diff % step) + step) % step;
  return isoAdd(today, ahead);
}

/** Where a job stands for paying commission. */
export type PayFacts = { stage: Stage; depositCents: number; paidCents: number; priceCents: number };

function reached(point: PayPoint, f: PayFacts): boolean {
  const pastSale = !["lead", "needs_measurement", "measured", "presented", "lost"].includes(f.stage);
  if (point === "sold") return pastSale;
  if (point === "deposit") return pastSale && (f.depositCents > 0 || f.paidCents > 0);
  if (point === "completed") return ["complete", "invoiced", "depreciation_release", "closed"].includes(f.stage);
  return pastSale && f.priceCents > 0 && f.paidCents >= f.priceCents;
}

/**
 * How much of a job's commission can be paid by now under the plan, and, when some is still to come,
 * what it's waiting for.
 */
export function payableCommission(
  plan: CommissionPlan,
  earnedCents: number,
  facts: PayFacts,
): { payableCents: number; waitingFor: string | null } {
  const wait = (p: PayPoint) =>
    ({
      sold: "Waiting on the contract",
      deposit: "Waiting on the deposit",
      completed: "Waiting until the job is completed",
      collected: "Waiting on the final check",
    })[p];
  if (plan.payOn !== "split") {
    return reached(plan.payOn, facts)
      ? { payableCents: earnedCents, waitingFor: null }
      : { payableCents: 0, waitingFor: wait(plan.payOn) };
  }
  const first = Math.round((earnedCents * plan.split.firstPercent) / 100);
  const firstIn = reached(plan.split.firstOn, facts);
  const restIn = reached(plan.split.restOn, facts);
  if (firstIn && restIn) return { payableCents: earnedCents, waitingFor: null };
  if (firstIn) return { payableCents: first, waitingFor: `Rest ${wait(plan.split.restOn).toLowerCase()}` };
  return { payableCents: 0, waitingFor: wait(plan.split.firstOn) };
}

export type CommissionTerms = { rate: number; basis: "contract" | "profit"; commissionCents: number; why: string };

/** What a rep is owed on a sale (or on a change order), from the company's plan. */
export function commissionFor(
  plan: CommissionPlan,
  input: {
    repId: string | null;
    selfGenerated: boolean;
    priceCents: number;
    /** Job costs before commission (materials, tax, labor, delivery, dump, management). */
    directCents: number;
    overrideCents: number;
    pricingRate: number;
  },
): CommissionTerms {
  const rep = input.repId ? plan.repRates.find((r) => r.userId === input.repId) : undefined;
  const leadRate = input.selfGenerated ? plan.selfLeadRate : plan.companyLeadRate;
  const r = rep?.rate ?? leadRate ?? input.pricingRate;
  const why = rep
    ? "rep's own rate"
    : leadRate !== null
      ? input.selfGenerated
        ? "self-generated lead rate"
        : "company lead rate"
      : "Pricing commission %";
  const base =
    plan.basis === "profit"
      ? Math.max(0, input.priceCents - input.directCents - input.overrideCents)
      : input.priceCents;
  return { rate: r, basis: plan.basis, commissionCents: Math.round(base * r), why };
}
export * from "./canvass.js";
