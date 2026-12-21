import { describe, expect, it } from "vitest";
import {
  DEFAULT_PRICING_SETTINGS,
  PricingError,
  quoteOption,
  quoteRoof,
  resolveItem,
  takeoff,
  wasteRateFor,
  type PriceItem,
  type PricingSettings,
  type RoofMeasurement,
  type ShingleOption,
} from "../src/index.js";

// Test price list with the prototype's unit prices (cents).
const PRICE_LIST: PriceItem[] = [
  { itemNumber: "SH-A", description: "Class 3 impact shingle", unitCents: 11_100, uom: "SQ" },
  { itemNumber: "SH-B", description: "Class 4 impact shingle", unitCents: 13_200, uom: "SQ" },
  { itemNumber: "ST-1", description: "Starter strip brand", unitCents: 6_899, uom: "BD" },
  { itemNumber: "HR-1", description: "Hip and ridge cap brand", unitCents: 7_350, uom: "BD" },
  { itemNumber: "UL-G", description: "Generic synthetic felt 10 SQ", unitCents: 5_550, uom: "RL" },
  { itemNumber: "UL-G2", description: "Premium synthetic felt 10 SQ", unitCents: 6_400, uom: "RL" },
  { itemNumber: "UL-B", description: "Brand synthetic underlayment", unitCents: 8_150, uom: "RL" },
  { itemNumber: "IW-G", description: "Generic peel and stick ice and water", unitCents: 5_850, uom: "RL" },
  { itemNumber: "IW-B", description: "Brand ice and water shield", unitCents: 9_900, uom: "RL" },
  { itemNumber: "DE-1", description: "Drip edge 10 ft", unitCents: 650, uom: "PC" },
  { itemNumber: "RV-1", description: "Ridge vent 4 ft", unitCents: 1_500, uom: "PC" },
  { itemNumber: "PB-1", description: "Plastic pipe boot", unitCents: 1_000, uom: "EA" },
  { itemNumber: "SE-1", description: "Roof sealant tube", unitCents: 820, uom: "EA" },
  { itemNumber: "PT-1", description: "Accessory spray paint", unitCents: 689, uom: "EA" },
  { itemNumber: "OSB-716", description: "7/16 OSB sheet", unitCents: 2_200, uom: "SHT" },
];

const shared = {
  starter: { itemNumber: "ST-1" },
  hipRidge: { itemNumber: "HR-1" },
  dripEdge: { itemNumber: "DE-1" },
  ridgeVent: { itemNumber: "RV-1" },
  pipeBoot: { itemNumber: "PB-1" },
  sealant: { itemNumber: "SE-1" },
  paint: { itemNumber: "PT-1" },
  decking: { itemNumber: "OSB-716" },
};

const GOOD: ShingleOption = {
  key: "class3",
  label: "Class 3 impact",
  warranty: "Manufacturer limited lifetime",
  items: {
    ...shared,
    field: { itemNumber: "SH-A" },
    underlayment: { cheapestMatching: ["synthetic", "felt"] },
    iceWater: { cheapestMatching: ["peel and stick", "ice and water"] },
  },
};

const BETTER: ShingleOption = {
  key: "class4",
  label: "Class 4 impact",
  warranty: "Manufacturer system warranty",
  items: {
    ...shared,
    field: { itemNumber: "SH-B" },
    underlayment: { itemNumber: "UL-B" },
    iceWater: { itemNumber: "IW-B" },
  },
};

// How the original CRM built the sample roof: ice and water at eaves and valleys,
// 2 pipe boots, nothing extra around penetrations.
const ORIGINAL: PricingSettings = {
  ...DEFAULT_PRICING_SETTINGS,
  rules: { ...DEFAULT_PRICING_SETTINGS.rules, iceWaterAtEaves: true, pipeBoots: 2, iceWaterSqftPerPenetration: 0 },
};

const ROOF: RoofMeasurement = {
  squares: 25.59,
  pitch: "6/12",
  wasteRate: 0.12,
  eaveFt: 150,
  rakeFt: 110,
  ridgeFt: 52,
  hipFt: 40,
  valleyFt: 30,
  counterFlashingFt: 0,
  deckingSheets: 2,
  layers: 1,
};

describe("matches the original CRM to the cent", () => {
  const [good, better] = quoteRoof(ROOF, [GOOD, BETTER], PRICE_LIST, ORIGINAL);

  it("for the Class 3 option", () => {
    expect(good).toMatchObject({
      orderSquares: 28.66,
      materialCents: 478_706,
      taxCents: 44_280,
      laborCents: 291_910,
      directCents: 887_396,
      priceCents: 2_335_300,
      commissionCents: 233_530,
      overrideCents: 70_059,
      gpCents: 1_144_315,
      depositCents: 700_600,
      financePriceCents: 2_615_500,
      financeDownCents: 261_600,
    });
  });

  it("for the Class 4 option", () => {
    expect(better).toMatchObject({
      materialCents: 563_606,
      taxCents: 52_134,
      directCents: 980_150,
      priceCents: 2_579_300,
      commissionCents: 257_930,
      overrideCents: 77_379,
      gpCents: 1_263_841,
      depositCents: 773_800,
      financePriceCents: 2_888_800,
      financeDownCents: 288_900,
    });
  });
});

describe("material lines (these become the supplier PO)", () => {
  it("carry the supplier's item numbers, quantities and prices, and add up to the material total", () => {
    const [good] = quoteRoof(ROOF, [GOOD], PRICE_LIST, ORIGINAL);
    expect(good!.materialLines.map((l) => [l.itemNumber, l.quantity, l.uom])).toEqual([
      ["SH-A", 29, "SQ"],
      ["ST-1", 3, "BD"],
      ["HR-1", 5, "BD"],
      ["UL-G", 3, "RL"],
      ["IW-G", 4, "RL"],
      ["DE-1", 26, "PC"],
      ["RV-1", 23, "PC"],
      ["PB-1", 2, "EA"],
      ["SE-1", 1, "EA"],
      ["PT-1", 1, "EA"],
      ["OSB-716", 2, "SHT"],
    ]);
    expect(good!.materialLines.reduce((s, l) => s + l.extendedCents, 0)).toBe(good!.materialCents);
  });

  it('"generic" picks the cheapest matching item on the price list', () => {
    expect(resolveItem({ cheapestMatching: ["synthetic", "felt"] }, PRICE_LIST)?.itemNumber).toBe("UL-G");
    expect(resolveItem({ cheapestMatching: ["metal panel"] }, PRICE_LIST)).toBeNull();
  });

  it("follow the default material rules: 3 pipe boots, ice and water in valleys and around penetrations", () => {
    const q = takeoff(ROOF, DEFAULT_PRICING_SETTINGS);
    expect(q.pipeBoot).toBe(3);
    // 30 ft valley x 6 ft + 3 penetrations x 9 sq ft = 207 sq ft = 2 rolls of 200 sq ft
    expect(q.iceWater).toBe(2);
    // starter and drip edge run all eaves and rakes: 260 ft
    expect(q.starter).toBe(3);
    expect(q.dripEdge).toBe(26);
  });

  it("refuse to quote when an item is missing from the price list, and say which", () => {
    const missing = PRICE_LIST.filter((i) => i.itemNumber !== "HR-1");
    try {
      quoteOption(ROOF, GOOD, missing, ORIGINAL);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(PricingError);
      expect((error as PricingError).problems).toEqual(["Class 3 impact: no price-list item for hipRidge."]);
    }
  });
});

describe("margin", () => {
  it("never goes under the contractor's floor", () => {
    expect(() => quoteOption(ROOF, GOOD, PRICE_LIST, ORIGINAL, 0.29)).toThrow(/can't be under 30%/);
    expect(() => quoteOption(ROOF, GOOD, PRICE_LIST, ORIGINAL, 0.3)).not.toThrow();
  });

  it("stacked and straight bases differ the way the handoff describes", () => {
    const stacked = quoteOption(ROOF, GOOD, PRICE_LIST, ORIGINAL, 0.49);
    const straight = quoteOption(ROOF, GOOD, PRICE_LIST, { ...ORIGINAL, marginBasis: "straight" }, 0.62);
    // 49% stacked equals 62% straight: same divisor, same price.
    expect(straight.priceCents).toBe(stacked.priceCents);
    expect(straight.marginBasis).toBe("straight");
  });

  it("gross profit on the price equals the target, within rounding to the dollar", () => {
    const q = quoteOption(ROOF, GOOD, PRICE_LIST, ORIGINAL);
    expect(Math.abs(q.gpCents / q.priceCents - 0.49)).toBeLessThan(0.001);
  });
});

describe("roof inputs", () => {
  it("waste is 12% under 8/12 and 15% from 8/12 up", () => {
    expect(wasteRateFor(DEFAULT_PRICING_SETTINGS, "7/12")).toBe(0.12);
    expect(wasteRateFor(DEFAULT_PRICING_SETTINGS, "8/12")).toBe(0.15);
  });

  it("steeper roofs cost more labor per square", () => {
    const low = quoteOption({ ...ROOF, pitch: "6/12" }, GOOD, PRICE_LIST, ORIGINAL).laborCents;
    const steep = quoteOption({ ...ROOF, pitch: "12/12" }, GOOD, PRICE_LIST, ORIGINAL).laborCents;
    expect(steep - low).toBe(Math.round(25.59 * (10_000 - 9_000)));
  });

  it("won't price a roof without a measurement or with a bad pitch", () => {
    expect(() => quoteOption({ ...ROOF, squares: 0 }, GOOD, PRICE_LIST, ORIGINAL)).toThrow(/needs a measurement/);
    expect(() => quoteOption({ ...ROOF, pitch: "steep" }, GOOD, PRICE_LIST, ORIGINAL)).toThrow(/isn't valid/);
  });
});

describe("settings checks", () => {
  it("the defaults are fine", async () => {
    const { pricingProblems } = await import("../src/index.js");
    expect(pricingProblems(DEFAULT_PRICING_SETTINGS)).toEqual([]);
  });
  it("catch typos and settings that can't make money", async () => {
    const { pricingProblems } = await import("../src/index.js");
    const bad = pricingProblems({
      ...DEFAULT_PRICING_SETTINGS,
      gpTarget: 4.9,
      gpFloor: 0.6,
      commissionRate: 0.5,
      deliveryCents: -1,
      wasteByPitch: [
        { maxRise: 10, rate: 0.12 },
        { maxRise: 7, rate: 0.15 },
        { maxRise: null, rate: 0.2 },
      ],
    });
    expect(bad).toContain("Gross profit target must be between 5% and 80%.");
    expect(bad).toContain("Commission must be between 0% and 30%.");
    expect(bad).toContain("Delivery must be between $0 and $10,000.");
    expect(bad).toContain("Waste pitch steps must go up, like 7/12 then 10/12.");
    const tight = pricingProblems({
      ...DEFAULT_PRICING_SETTINGS,
      gpTarget: 0.8,
      commissionRate: 0.12,
      overrideRate: 0.05,
    });
    expect(tight.some((m) => m.includes("leave too little"))).toBe(true);
  });
});
