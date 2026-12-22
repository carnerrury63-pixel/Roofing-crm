import { describe, expect, it } from "vitest";
import {
  balanceCents,
  canMove,
  formatDollars,
  insuranceGateProblems,
  MILESTONES,
  milestoneOf,
  nextStages,
  STAGE_LABELS,
  validateCustomStatuses,
  type GateSettings,
  type JobSnapshot,
  type Stage,
} from "../src/index.js";
import {
  claimMoney,
  DEFAULT_APPROVAL_RULES,
  isBackward,
  normalizeApprovalRules,
  overrideProblem,
  commissionFor,
  DEFAULT_COMMISSION_PLAN,
  normalizeCommissionPlan,
} from "../src/index.js";

const SETTINGS: GateSettings = { depositRate: 0.3, insuranceGateBlocking: false };
const TODAY = "2027-01-10";

const base: JobSnapshot = {
  track: "retail",
  stage: "lead",
  hasMeasurement: false,
  measurementChecked: false,
  hasQuote: false,
  contractSigned: false,
  signedOn: null,
  selectedOptionKey: null,
  colorsChosen: false,
  priceCents: null,
  depositVerifiedCents: 0,
  crewAssigned: false,
  supplierAssigned: false,
  installDate: null,
  cancellationWindowEndsOn: null,
  fundingConfirmed: false,
  deductibleCollectedOrScheduled: false,
  mustHaveSupplementsSent: false,
};

const job = (over: Partial<JobSnapshot>): JobSnapshot => ({ ...base, ...over });

describe("stages", () => {
  it("only allow the next step, or lost", () => {
    expect(nextStages(job({ stage: "lead" }))).toEqual(["needs_measurement", "lost"]);
    const skip = canMove(job({ stage: "lead" }), "sold", SETTINGS, TODAY);
    expect(skip.ok).toBe(false);
    expect(skip.problems[0]).toBe("A job can't go from New lead to Sold.");
  });

  it("closed and lost jobs go nowhere", () => {
    expect(nextStages(job({ stage: "closed" }))).toEqual([]);
    expect(nextStages(job({ stage: "lost" }))).toEqual([]);
  });

  it("insurance jobs pass through the claim stages after sold", () => {
    expect(nextStages(job({ track: "insurance", stage: "sold" }))).toEqual(["claim_filed", "lost"]);
    expect(nextStages(job({ track: "retail", stage: "sold" }))).toEqual(["ready", "lost"]);
  });
});

describe("measurement and quote", () => {
  it("can't be priced until measured and office-checked", () => {
    const s = job({ stage: "needs_measurement" });
    expect(canMove(s, "measured", SETTINGS, TODAY).problems).toEqual(["Add the roof measurement first."]);
    expect(canMove({ ...s, hasMeasurement: true }, "measured", SETTINGS, TODAY).problems).toEqual([
      "The office check of the measurement isn't done.",
    ]);
    expect(canMove({ ...s, hasMeasurement: true, measurementChecked: true }, "measured", SETTINGS, TODAY).ok).toBe(
      true,
    );
  });
});

describe("sold (accepted)", () => {
  it("needs a signed contract, the chosen option and the shingle color", () => {
    const r = canMove(job({ stage: "presented" }), "sold", SETTINGS, TODAY);
    expect(r.problems).toEqual([
      "Enter the date the contract was signed.",
      "Pick which shingle option the homeowner chose.",
      "Pick the shingle color so the order has the right item numbers.",
    ]);
    const ok = canMove(
      job({ stage: "presented", contractSigned: true, selectedOptionKey: "class4", colorsChosen: true }),
      "sold",
      SETTINGS,
      TODAY,
    );
    expect(ok.ok).toBe(true);
  });
});

describe("retail deposit gate", () => {
  const sold = job({ stage: "sold", priceCents: 2_335_300 });

  it("blocks production until 30% is verified", () => {
    expect(canMove({ ...sold, depositVerifiedCents: 700_000 }, "ready", SETTINGS, TODAY).problems).toEqual([
      "Record the 30% deposit ($7,006.00) under Payments first.",
    ]);
    expect(canMove({ ...sold, depositVerifiedCents: 700_600 }, "ready", SETTINGS, TODAY).ok).toBe(true);
  });

  it("uses the contractor's own deposit rate", () => {
    expect(
      canMove({ ...sold, depositVerifiedCents: 467_100 }, "ready", { ...SETTINGS, depositRate: 0.2 }, TODAY).ok,
    ).toBe(true);
  });
});

describe("insurance production gate", () => {
  const ins = job({ track: "insurance", stage: "scope_received", contractSigned: true });

  it("lists every missing item in plain words", () => {
    expect(insuranceGateProblems({ ...ins, cancellationWindowEndsOn: "2027-01-12" }, TODAY)).toEqual([
      "The cancellation window is open until 2027-01-12.",
      "Funding isn't confirmed.",
      "The deductible isn't collected or scheduled (never waived).",
      "Must-have supplements haven't been sent.",
      "Selections aren't made.",
    ]);
  });

  it("warns but allows the move until the contractor turns blocking on", () => {
    const warn = canMove(ins, "ready", SETTINGS, TODAY);
    expect(warn.ok).toBe(true);
    expect(warn.warnings.length).toBeGreaterThan(0);
    const block = canMove(ins, "ready", { ...SETTINGS, insuranceGateBlocking: true }, TODAY);
    expect(block.ok).toBe(false);
  });

  it("passes when all five items are met and the window has closed", () => {
    const met = {
      ...ins,
      cancellationWindowEndsOn: "2027-01-09",
      fundingConfirmed: true,
      deductibleCollectedOrScheduled: true,
      mustHaveSupplementsSent: true,
      colorsChosen: true,
    };
    expect(canMove(met, "ready", { ...SETTINGS, insuranceGateBlocking: true }, TODAY)).toEqual({
      ok: true,
      problems: [],
      warnings: [],
    });
  });
});

describe("scheduling", () => {
  it("needs a crew, a supplier and an install date", () => {
    expect(canMove(job({ stage: "ready" }), "scheduled", SETTINGS, TODAY).problems).toEqual([
      "Assign a crew.",
      "Assign a supplier.",
      "Set the install date.",
    ]);
    const ok = canMove(
      job({ stage: "ready", crewAssigned: true, supplierAssigned: true, installDate: "2027-01-20" }),
      "scheduled",
      SETTINGS,
      TODAY,
    );
    expect(ok.ok).toBe(true);
  });
});

describe("milestones and custom statuses", () => {
  it("every stage rolls up into one of the 7 milestones", () => {
    for (const stage of Object.keys(STAGE_LABELS) as Stage[]) expect(MILESTONES).toContain(milestoneOf(stage));
    expect(milestoneOf("presented")).toBe("prospect");
    expect(milestoneOf("scheduled")).toBe("approved");
    expect(milestoneOf("lost")).toBe("cancelled");
  });

  it("completed work is invoiced before it closes", () => {
    expect(nextStages(job({ stage: "complete" }))).toEqual(["invoiced", "lost"]);
    expect(nextStages(job({ track: "insurance", stage: "invoiced" }))).toEqual([
      "depreciation_release",
      "closed",
      "lost",
    ]);
  });

  it("checks a contractor's statuses before saving them", () => {
    expect(
      validateCustomStatuses([
        { key: "follow-up", label: "Follow-up", stage: "presented", checklist: ["Call in 2 days", "Text photos"] },
      ]),
    ).toEqual([]);
    expect(
      validateCustomStatuses([
        { key: "Bad Key", label: "", stage: "presented", checklist: [""] },
        { key: "x", label: "X", stage: "nowhere" as Stage, checklist: [] },
        { key: "x", label: "Y", stage: "sold", checklist: [] },
      ]),
    ).toEqual([
      '"Bad Key" needs lowercase letters, numbers or dashes.',
      'Status "Bad Key" needs a name.',
      'Status "" has an empty checklist item.',
      'Status "X" is under an unknown stage.',
      'Two statuses use "x".',
    ]);
  });
});

describe("finishing a job", () => {
  it("flags a job completed before the crew checked every step, but allows it", () => {
    const partly = canMove(job({ stage: "in_progress", crewStepsDone: 4 }), "complete", SETTINGS, TODAY);
    expect(partly.ok).toBe(true);
    expect(partly.warnings).toEqual(["The crew checked off 4 of 6 install steps on the app."]);
    expect(canMove(job({ stage: "in_progress", crewStepsDone: 6 }), "complete", SETTINGS, TODAY).warnings).toEqual([]);
  });

  it("invoices only a priced job", () => {
    expect(canMove(job({ stage: "complete", priceCents: null }), "invoiced", SETTINGS, TODAY).problems).toEqual([
      "The job has no contract price to invoice.",
    ]);
    expect(canMove(job({ stage: "complete", priceCents: 2_335_300 }), "invoiced", SETTINGS, TODAY).ok).toBe(true);
  });

  it("closes only when paid in full", () => {
    const priced = { stage: "invoiced" as const, priceCents: 2_335_300 };
    const owed = canMove(job({ ...priced, paidCents: 700_600 }), "closed", SETTINGS, TODAY);
    expect(owed.problems).toEqual([`${formatDollars(1_634_700)} is still owed. Record the final payment first.`]);
    expect(canMove(job({ ...priced, paidCents: 2_335_300 }), "closed", SETTINGS, TODAY).ok).toBe(true);
    expect(balanceCents({ priceCents: 1000, paidCents: 1500 })).toBe(0);
  });

  it("insurance claims need the carrier and claim number before Claim filed", () => {
    const sold = job({ track: "insurance", stage: "sold" });
    expect(canMove({ ...sold, claimEntered: false }, "claim_filed", SETTINGS, TODAY).problems).toEqual([
      "Enter the carrier and claim number in the Claim section first.",
    ]);
    expect(canMove({ ...sold, claimEntered: true }, "claim_filed", SETTINGS, TODAY).ok).toBe(true);
  });

  it("insurance jobs can go through depreciation release before closing", () => {
    const ins = job({ track: "insurance", stage: "invoiced" });
    expect(nextStages(ins)).toEqual(["depreciation_release", "closed", "lost"]);
  });
});

describe("manager overrides", () => {
  it("lets owners and managers skip only the steps that allow it, with a real reason", () => {
    const reason = "Financing approved; deposit comes with the first draw.";
    expect(overrideProblem({ allowed: true, to: "ready", reason })).toBeNull();
    expect(overrideProblem({ allowed: true, to: "closed", reason })).toBeNull();
    expect(overrideProblem({ allowed: true, to: "claim_filed", reason })).toBeNull();
    expect(overrideProblem({ allowed: false, to: "ready", reason })).toMatch(/doesn't let your role/);
    expect(overrideProblem({ allowed: true, to: "sold", reason })).toMatch(/can't be overridden/);
    expect(overrideProblem({ allowed: true, to: "scheduled", reason })).toMatch(/can't be overridden/);
    expect(overrideProblem({ allowed: true, to: "ready", reason: "   ok   " })).toMatch(/reason/);
  });
});

describe("moving back a step", () => {
  it("doesn't re-check the deposit when rain moves a scheduled job back to Ready", () => {
    expect(isBackward("scheduled", "ready")).toBe(true);
    expect(isBackward("ready", "scheduled")).toBe(false);
    expect(isBackward("sold", "lost")).toBe(false);
    const job = {
      track: "retail" as const,
      stage: "scheduled" as const,
      hasMeasurement: true,
      measurementChecked: true,
      hasQuote: true,
      contractSigned: true,
      signedOn: "2027-01-02",
      selectedOptionKey: "a",
      colorsChosen: true,
      priceCents: 1_000_000,
      depositVerifiedCents: 0,
      crewAssigned: true,
      supplierAssigned: true,
      installDate: "2027-02-01",
      cancellationWindowEndsOn: null,
      fundingConfirmed: false,
      deductibleCollectedOrScheduled: false,
      mustHaveSupplementsSent: false,
    };
    expect(canMove(job, "ready", { depositRate: 0.3, insuranceGateBlocking: false }, "2027-01-20").ok).toBe(true);
  });
});

describe("insurance claim money", () => {
  it("splits an $18,000 claim into first check, depreciation and the homeowner's deductible and upgrades", () => {
    const base = {
      scopeCents: 1_650_000,
      supplementsCents: 150_000,
      depreciationCents: 320_000,
      deductibleCents: 100_000,
      contractCents: 1_900_000,
    };
    const start = claimMoney({ ...base, payments: [] });
    expect(start).toMatchObject({
      approvedCents: 1_800_000,
      acvCents: 1_480_000,
      firstCheckCents: 1_380_000,
      upgradesCents: 100_000,
      homeownerShareCents: 200_000,
      firstCheckOutstandingCents: 1_380_000,
      depreciationOutstandingCents: 320_000,
      homeownerOutstandingCents: 200_000,
    });
    const mid = claimMoney({
      ...base,
      payments: [
        { kind: "insurance", amountCents: 1_380_000 },
        { kind: "deductible", amountCents: 100_000 },
      ],
    });
    expect(mid).toMatchObject({
      firstCheckOutstandingCents: 0,
      depreciationOutstandingCents: 320_000,
      homeownerOutstandingCents: 100_000,
    });
    const done = claimMoney({
      ...base,
      payments: [
        { kind: "insurance", amountCents: 1_380_000 },
        { kind: "deductible", amountCents: 100_000 },
        { kind: "final", amountCents: 100_000 },
        { kind: "insurance", amountCents: 320_000 },
      ],
    });
    expect(done).toMatchObject({
      firstCheckOutstandingCents: 0,
      depreciationOutstandingCents: 0,
      homeownerOutstandingCents: 0,
    });
    expect(done.insurancePaidCents + done.homeownerPaidCents).toBe(base.contractCents);
  });

  it("sends a refund of a carrier overpayment back to the carrier, not against the homeowner", () => {
    const m = claimMoney({
      scopeCents: 2_874_500,
      supplementsCents: 0,
      depreciationCents: 431_200,
      deductibleCents: 250_000,
      contractCents: 2_874_500,
      payments: [
        { kind: "insurance", amountCents: 2_193_300 },
        { kind: "deductible", amountCents: 250_000 },
        { kind: "insurance", amountCents: 436_200 },
        { kind: "refund", amountCents: -5_000 },
      ],
    });
    expect(m).toMatchObject({
      firstCheckOutstandingCents: 0,
      depreciationOutstandingCents: 0,
      homeownerOutstandingCents: 0,
    });
  });

  it("shows nothing owed once a contract smaller than the claim (after credits) is paid in full", () => {
    const m = claimMoney({
      scopeCents: 1_110_200,
      supplementsCents: 0,
      depreciationCents: 166_500,
      deductibleCents: 250_000,
      contractCents: 1_107_700,
      payments: [{ kind: "insurance", amountCents: 1_107_700 }],
    });
    expect(m).toMatchObject({
      firstCheckOutstandingCents: 0,
      depreciationOutstandingCents: 0,
      homeownerOutstandingCents: 0,
    });
  });
});

describe("company approval rules", () => {
  it("keeps the owner in every list, drops unknown values, and limits overridable steps", () => {
    const r = normalizeApprovalRules({
      overrideRoles: ["manager", "hacker"],
      refundRoles: [],
      overridableStages: ["ready", "sold"] as never,
      repDiscount: "percent",
      repDiscountMaxPct: 80,
    });
    expect(r.overrideRoles).toEqual(["owner", "manager"]);
    expect(r.refundRoles).toEqual(["owner"]);
    expect(r.overridableStages).toEqual(["ready"]);
    expect(r.repDiscountMaxPct).toBe(50);
    expect(
      overrideProblem({ allowed: true, to: "closed", reason: "Owner wrote off $40.", stages: r.overridableStages }),
    ).toMatch(/can't be overridden/);
    expect(normalizeApprovalRules(null)).toEqual(DEFAULT_APPROVAL_RULES);
  });
});

describe("commission plans", () => {
  const job = {
    repId: "11111111-1111-1111-1111-111111111111",
    selfGenerated: false,
    priceCents: 2_000_000,
    directCents: 1_100_000,
    overrideCents: 60_000,
    pricingRate: 0.1,
  };
  it("defaults to the Pricing % of the contract, so nothing changes until the owner sets a plan", () => {
    expect(commissionFor(DEFAULT_COMMISSION_PLAN, job)).toMatchObject({
      rate: 0.1,
      commissionCents: 200_000,
      why: "Pricing commission %",
    });
  });
  it("uses lead rates, then a rep's own rate, on contract or profit", () => {
    const plan = normalizeCommissionPlan({ companyLeadRate: 0.08, selfLeadRate: 0.12 });
    expect(commissionFor(plan, job).commissionCents).toBe(160_000);
    expect(commissionFor(plan, { ...job, selfGenerated: true }).commissionCents).toBe(240_000);
    const repPlan = normalizeCommissionPlan({ ...plan, repRates: [{ userId: job.repId, rate: 0.15 }] });
    expect(commissionFor(repPlan, job)).toMatchObject({ rate: 0.15, why: "rep's own rate" });
    const profit = normalizeCommissionPlan({ basis: "profit", companyLeadRate: 0.3 });
    expect(commissionFor(profit, job).commissionCents).toBe(Math.round((2_000_000 - 1_100_000 - 60_000) * 0.3));
  });
  it("caps rates at 50% and drops bad entries", () => {
    const p = normalizeCommissionPlan({
      companyLeadRate: 3,
      repRates: [{ userId: "x", rate: 0.1 }],
      payOn: "whenever" as never,
    });
    expect(p).toMatchObject({ companyLeadRate: 0.5, repRates: [], payOn: "sold" });
  });
});

describe("quote period", () => {
  it("counts days from the day the quote was made and clamps the setting", async () => {
    const { quoteGoodThrough, normalizeApprovalRules } = await import("../src/index.js");
    expect(quoteGoodThrough("2026-12-21", 30)).toBe("2027-01-20");
    expect(quoteGoodThrough("2026-02-27", 2)).toBe("2026-03-01");
    expect(quoteGoodThrough("2026-12-21", 0)).toBeNull();
    expect(normalizeApprovalRules({}).quoteValidDays).toBe(30);
    expect(normalizeApprovalRules({ quoteValidDays: 9999 }).quoteValidDays).toBe(365);
    expect(normalizeApprovalRules({ quoteValidDays: -3 }).quoteValidDays).toBe(0);
    expect(normalizeApprovalRules({ quoteValidDays: Number.NaN }).quoteValidDays).toBe(30);
  });
});
