import { describe, expect, it } from "vitest";
import { canMove, type JobSnapshot } from "../src/index.js";

const base: JobSnapshot = {
  track: "insurance",
  stage: "lead",
  division: "restoration",
  roomsScanned: 0,
  estimatePriced: false,
  workDaysScheduled: 0,
  hasMeasurement: false,
  measurementChecked: false,
  hasQuote: false,
  contractSigned: false,
  signedOn: null,
  selectedOptionKey: null,
  colorsChosen: true,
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
const settings = { depositRate: 0.3, insuranceGateBlocking: false };
const today = "2026-12-23";

describe("Restoration put-back steps", () => {
  it("moves on scanned rooms instead of a roof measurement", () => {
    expect(canMove({ ...base, stage: "needs_measurement" }, "measured", settings, today).problems).toEqual([
      "Scan at least one room with the scanner app first.",
    ]);
    expect(canMove({ ...base, stage: "needs_measurement", roomsScanned: 2 }, "measured", settings, today).ok).toBe(
      true,
    );
  });

  it("needs an estimate, then a signed authorization with a price, not shingle options", () => {
    expect(canMove({ ...base, stage: "measured" }, "presented", settings, today).ok).toBe(false);
    expect(canMove({ ...base, stage: "measured", estimatePriced: true }, "presented", settings, today).ok).toBe(true);
    expect(canMove({ ...base, stage: "presented" }, "sold", settings, today).problems).toEqual([
      "Enter the date the homeowner signed the work authorization.",
      "Enter the contract price with the work authorization.",
    ]);
    const signed = {
      ...base,
      stage: "presented" as const,
      contractSigned: true,
      signedOn: "2026-12-20",
      priceCents: 1845000,
    };
    expect(canMove(signed, "sold", settings, today).ok).toBe(true);
  });

  it("is scheduled by the work schedule, not one install date, crew and supplier", () => {
    expect(canMove({ ...base, stage: "ready" }, "scheduled", settings, today).problems).toEqual([
      "Add the work schedule first.",
    ]);
    expect(canMove({ ...base, stage: "ready", workDaysScheduled: 4 }, "scheduled", settings, today).ok).toBe(true);
  });

  it("leaves Roofing jobs exactly as they were", () => {
    const roof = { ...base, division: "roofing" as const, stage: "needs_measurement" as const, roomsScanned: 3 };
    expect(canMove(roof, "measured", settings, today).problems).toEqual(["Add the roof measurement first."]);
  });
});
