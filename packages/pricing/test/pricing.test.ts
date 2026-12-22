import { describe, expect, it } from "vitest";
import {
  DEFAULT_PRICING_SETTINGS,
  PricingError,
  quoteOption,
  quoteRoof,
  resolveItem,
  takeoff,
  wasteRateFor,
  coverageFromDescription,
  type PriceItem,
  type PricingSettings,
  type RoofMeasurement,
  type ShingleOption,
  checkPrice,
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
  { itemNumber: "NL-1", description: "Coil nail 1-1/4 box", unitCents: 3_500, uom: "BX" },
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
  nails: { itemNumber: "NL-1" },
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

// The original CRM's sample roof settings: ice and water at eaves and 6 ft valleys,
// 2 pipe boots, nothing extra around penetrations, $2/ft ridge vent labor. Unlike the
// original, ridge vent now runs ridges only (not hips) and nails are counted.
const ORIGINAL: PricingSettings = {
  ...DEFAULT_PRICING_SETTINGS,
  rules: {
    ...DEFAULT_PRICING_SETTINGS.rules,
    iceWaterAtEaves: true,
    iceWaterValleyWidthFt: 6,
    pipeBoots: 2,
    iceWaterSqftPerPenetration: 0,
  },
  labor: { ...DEFAULT_PRICING_SETTINGS.labor, ridgeVentPerFtCents: 200 },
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

describe("prices the sample roof to the cent", () => {
  const [good, better] = quoteRoof(ROOF, [GOOD, BETTER], PRICE_LIST, ORIGINAL);

  it("for the Class 3 option", () => {
    expect(good).toMatchObject({
      orderSquares: 28.66,
      materialCents: 470_706,
      taxCents: 43_540,
      laborCents: 283_910,
      directCents: 870_656,
      priceCents: 2_291_200,
      commissionCents: 229_120,
      overrideCents: 68_736,
      gpCents: 1_122_688,
      depositCents: 687_400,
      financePriceCents: 2_566_100,
      financeDownCents: 256_600,
    });
  });

  it("for the Class 4 option", () => {
    expect(better).toMatchObject({
      materialCents: 555_606,
      taxCents: 51_394,
      directCents: 963_410,
      priceCents: 2_535_300,
      commissionCents: 253_530,
      overrideCents: 76_059,
      gpCents: 1_242_301,
      depositCents: 760_600,
      financePriceCents: 2_839_500,
      financeDownCents: 284_000,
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
      ["RV-1", 13, "PC"],
      ["NL-1", 2, "BX"],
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
    // 30 ft valley x 3 ft + 3 penetrations x 9 sq ft = 117 sq ft = 1 roll of 200 sq ft
    expect(q.iceWater).toBe(1);
    // ridge vent on the 52 ft of ridge only, 4 ft sticks: 13; hips get cap, not vent
    expect(q.ridgeVent).toBe(13);
    // 28.66 order squares at 18 squares a box: 2 boxes of nails
    expect(q.nails).toBe(2);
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

describe("coverage comes from each item's own description", () => {
  it("reads feet per bundle or stick and squares per roll, so each brand orders right", () => {
    const c = coverageFromDescription;
    expect(c("hipRidge", '12" Malarkey Ridgeflex 227 H&R Brilliant Black 31LF')).toBe(31);
    expect(c("hipRidge", "GAF SG S-A-R Charcoal 25LF")).toBe(25);
    expect(c("hipRidge", "CT Shadow H&R Eng AR Moire Blk 30LF")).toBe(30);
    expect(c("hipRidge", "OC Proedge H&R AR Onyx Black 33LF")).toBe(33);
    expect(c("hipRidge", '12" Malarkey Ridgeflex 227 H&R Black Oak')).toBeNull();
    expect(c("starter", "Mal 210 Smart Start 114.9LF")).toBe(114.9);
    expect(c("starter", "Cert SwiftStart Starter 116'4\" LF/Bd")).toBeCloseTo(116.33, 2);
    expect(c("ridgeVent", "Lomanco PRO4-N Omniridge Pro 4'W/NL")).toBe(4);
    expect(c("ridgeVent", "GAF 12\" Cobra Snow Country 4' Adv")).toBe(4);
    expect(c("underlayment", "Mal 1029 Secure Start Lite Synthetc 10SQ")).toBe(10);
    expect(c("iceWater", "Mal Arctic Seal 401 Undrly 2SQ")).toBe(200);
    expect(c("iceWater", "GAF Weatherwatch 36\"X66.7' 2SQ/RL")).toBe(200);
    expect(c("field", "Mal Vista AR 252 Black Oak 3BDL/SQ")).toBeNull();
  });

  it("orders hip and ridge by the bundle's own length", () => {
    const list = PRICE_LIST.map((i) => (i.itemNumber === "HR-1" ? { ...i, description: "Ridge cap 31LF" } : i));
    const [q] = quoteRoof(ROOF, [GOOD], list, ORIGINAL);
    // 52 ft ridge + 40 ft hip = 92 ft at 31 ft a bundle = 3 bundles (20 ft a bundle would be 5)
    expect(q!.materialLines.find((l) => l.role === "hipRidge")?.quantity).toBe(3);
  });
});

describe("selling at a different price", () => {
  const s = { commissionRate: 0.1, overrideRate: 0.03, gpFloor: 0.25, marginBasis: "stacked" as const };
  const option = { directCents: 1_000_000, priceCents: 1_800_000 };

  it("moves commission, override and profit with the price", () => {
    const c = checkPrice(option, s, 1_700_000);
    expect(c.commissionCents).toBe(170_000);
    expect(c.overrideCents).toBe(51_000);
    expect(c.gpCents).toBe(1_700_000 - 1_000_000 - 170_000 - 51_000);
    expect(c.belowFloor).toBe(false);
  });

  it("finds the cheapest whole-dollar price that keeps the floor, and flags anything under it", () => {
    const c = checkPrice(option, s, 1_000_000);
    // 1,000,000 / (1 - 0.13 - 0.25) = 1,612,903.2 -> $16,130
    expect(c.floorPriceCents).toBe(1_613_000);
    expect(c.belowFloor).toBe(true);
    expect(checkPrice(option, s, c.floorPriceCents).belowFloor).toBe(false);
    expect(checkPrice(option, s, c.floorPriceCents - 100).belowFloor).toBe(true);
  });

  it("refuses a zero, negative or fractional-cent price", () => {
    expect(() => checkPrice(option, s, 0)).toThrow(PricingError);
    expect(() => checkPrice(option, s, -5)).toThrow(PricingError);
    expect(() => checkPrice(option, s, 10.5)).toThrow(PricingError);
  });
});
