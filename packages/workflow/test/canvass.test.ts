import { describe, expect, it } from "vitest";
import {
  addressKey,
  DOOR_STATUS,
  insideRing,
  jobDoorStatus,
  ringCrossesItself,
  ringsOverlap,
  type Ring,
} from "../src/index.js";

const box = (x: number, y: number, s = 1): Ring => [[x, y], [x + s, y], [x + s, y + s], [x, y + s]]; // prettier-ignore

describe("addresses", () => {
  it("treats different spellings as one door", () => {
    for (const s of ["123 Main Street", "123 MAIN ST.", " 123  main st "]) expect(addressKey(s)).toBe("123 MAIN ST");
    expect(addressKey("45 North Oak Drive Apt 2")).toBe(addressKey("45 N Oak Dr #2"));
  });
  it("keeps neighbors and duplex units apart", () => {
    expect(addressKey("123 Main St")).not.toBe(addressKey("125 Main St"));
    expect(addressKey("123 Main St Unit A")).not.toBe(addressKey("123 Main St Unit B"));
    expect(addressKey("123 Main St")).not.toBe(addressKey("123 Main Ave"));
  });
});

describe("areas", () => {
  it("knows inside from outside", () => {
    expect(insideRing(box(0, 0), 0.5, 0.5)).toBe(true);
    expect(insideRing(box(0, 0), 1.5, 0.5)).toBe(false);
  });
  it("finds overlaps, one inside another, and exact copies, but not neighbors sharing a street", () => {
    expect(ringsOverlap(box(0, 0), box(0.5, 0.5))).toBe(true);
    expect(ringsOverlap(box(0, 0, 4), box(1, 1))).toBe(true);
    expect(ringsOverlap(box(0, 0), box(0, 0))).toBe(true);
    expect(ringsOverlap(box(0, 0), box(1, 0))).toBe(false);
    expect(ringsOverlap(box(0, 0), box(5, 5))).toBe(false);
  });
  it("refuses a figure eight", () => {
    expect(ringCrossesItself([[0, 0], [1, 1], [1, 0], [0, 1]])).toBe(true); // prettier-ignore
    expect(ringCrossesItself(box(0, 0))).toBe(false);
  });
});

describe("door statuses", () => {
  it("follow the job, and a lost job hands the door back", () => {
    const none = { inspectionDone: false, inspectionBooked: false, visitBooked: false };
    expect(jobDoorStatus({ stage: "lead", ...none })).toBe("interested");
    expect(jobDoorStatus({ stage: "lead", ...none, inspectionBooked: true })).toBe("inspection_scheduled");
    expect(jobDoorStatus({ stage: "measured", ...none, inspectionDone: true })).toBe("inspection_completed");
    expect(jobDoorStatus({ stage: "presented", ...none })).toBe("estimate_delivered");
    expect(jobDoorStatus({ stage: "ready", ...none })).toBe("contract_signed");
    expect(jobDoorStatus({ stage: "closed", ...none })).toBe("customer_exists");
    expect(jobDoorStatus({ stage: "lost", ...none })).toBeNull();
  });
  it("never rely on color alone", () => {
    const worked = Object.entries(DOOR_STATUS).filter(([k]) => k !== "untouched");
    expect(new Set(worked.map(([, s]) => s.mark)).size).toBe(worked.length);
    expect(new Set(worked.map(([, s]) => s.color)).size).toBe(worked.length);
  });
});
