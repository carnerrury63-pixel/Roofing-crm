/**
 * The one pricing engine. The CRM, instant quote, presentation and material orders
 * all call quoteRoof with the contractor's own settings and active price list, so
 * they can never disagree. All money is integer cents.
 */

export type PriceItem = { itemNumber: string; description: string; unitCents: number; uom: string };

export type MaterialRole =
  | "field"
  | "starter"
  | "hipRidge"
  | "underlayment"
  | "iceWater"
  | "dripEdge"
  | "ridgeVent"
  | "nails"
  | "pipeBoot"
  | "sealant"
  | "paint"
  | "decking";

export const MATERIAL_ROLES: readonly MaterialRole[] = [
  "field",
  "starter",
  "hipRidge",
  "underlayment",
  "iceWater",
  "dripEdge",
  "ridgeVent",
  "nails",
  "pipeBoot",
  "sealant",
  "paint",
  "decking",
];

/** What a role matches when an option doesn't name an item (older options saved before the role existed). */
export const DEFAULT_ROLE_MATCH: Record<MaterialRole, string[]> = {
  field: ["shingle"],
  starter: ["starter"],
  hipRidge: ["ridge"],
  underlayment: ["underlayment"],
  iceWater: ["ice"],
  dripEdge: ["drip edge"],
  ridgeVent: ["ridge", "4'"],
  nails: ["coil nail"],
  pipeBoot: ["pipe"],
  sealant: ["sealant"],
  paint: ["paint"],
  decking: ["osb"],
};

/** A specific item, or "generic": the cheapest price-list item whose description has every word. */
export type ItemChoice = { itemNumber: string } | { cheapestMatching: string[] };

export type ShingleOption = {
  key: string;
  label: string;
  warranty: string;
  items: Record<MaterialRole, ItemChoice>;
};

export type Coverage = {
  /** How many squares one price-list unit of field shingles covers (1 when priced per SQ). */
  fieldSquaresPerUnit: number;
  starterFtPerUnit: number;
  hipRidgeFtPerUnit: number;
  underlaymentSquaresPerUnit: number;
  iceWaterSqftPerUnit: number;
  dripEdgeFtPerUnit: number;
  ridgeVentFtPerUnit: number;
  /** Squares one box of coil nails covers. */
  nailsSquaresPerUnit: number;
};

export type MaterialRules = {
  iceWaterAtEaves: boolean;
  iceWaterEaveWidthFt: number;
  iceWaterValleyWidthFt: number;
  /** Ice and water square feet around each penetration (pipe boot). */
  iceWaterSqftPerPenetration: number;
  pipeBoots: number;
  sealantPerJob: number;
  paintPerJob: number;
};

export type LaborRates = {
  /** Per-square tear-off and install, by pitch. Bands sorted by maxRise; null = and up. */
  perSquareByPitch: { maxRise: number | null; cents: number }[];
  dripEdgePerFtCents: number;
  ridgeVentPerFtCents: number;
  counterFlashingPerFtCents: number;
  deckingPerSheetCents: number;
  deadValleyEachCents: number;
  extraLayerPerSquareCents: number;
};

export type MarginBasis = "stacked" | "straight";

export type PricingSettings = {
  coverage: Coverage;
  rules: MaterialRules;
  labor: LaborRates;
  deliveryCents: number;
  dumpCents: number;
  projectManagementCents: number;
  materialTaxRate: number;
  commissionRate: number;
  overrideRate: number;
  gpTarget: number;
  gpFloor: number;
  /**
   * stacked: price = direct / (1 - commission - override - GP); GP is what's left after paying them.
   * straight: price = direct / (1 - GP); GP is margin on direct cost, commission and override come out of it.
   * Open decision for each contractor; quotes say which basis they used.
   */
  marginBasis: MarginBasis;
  depositRate: number;
  financeFactor: number;
  financeDownRate: number;
  /** Waste by pitch; bands sorted by maxRise; null = and up. */
  wasteByPitch: { maxRise: number | null; rate: number }[];
};

export type RoofMeasurement = {
  squares: number;
  pitch: string;
  eaveFt: number;
  rakeFt: number;
  ridgeFt: number;
  hipFt: number;
  valleyFt: number;
  counterFlashingFt?: number;
  penetrations?: number;
  deckingSheets?: number;
  /** Total layers to tear off; one is included. */
  layers?: number;
  deadValleys?: number;
  /** Overrides the pitch-based waste. */
  wasteRate?: number;
};

export type MaterialLine = {
  role: MaterialRole;
  itemNumber: string;
  description: string;
  quantity: number;
  uom: string;
  unitCents: number;
  extendedCents: number;
};

export type OptionQuote = {
  key: string;
  label: string;
  warranty: string;
  marginBasis: MarginBasis;
  gp: number;
  orderSquares: number;
  materialLines: MaterialLine[];
  materialCents: number;
  taxCents: number;
  deliveryCents: number;
  laborCents: number;
  dumpCents: number;
  projectManagementCents: number;
  directCents: number;
  priceCents: number;
  commissionCents: number;
  overrideCents: number;
  gpCents: number;
  depositCents: number;
  financePriceCents: number;
  financeDownCents: number;
};

export class PricingError extends Error {
  override readonly name = "PricingError";
  constructor(
    message: string,
    readonly problems: string[] = [message],
  ) {
    super(message);
  }
}

export function riseOf(pitch: string): number {
  const rise = Number(String(pitch).split("/")[0]);
  if (!Number.isFinite(rise) || rise < 0 || rise > 24)
    throw new PricingError(`Pitch "${pitch}" isn't valid. Use 6/12.`);
  return rise;
}

function band<T extends { maxRise: number | null }>(bands: T[], rise: number): T {
  const found = bands.find((b) => b.maxRise === null || rise <= b.maxRise);
  if (!found) throw new PricingError(`No rate covers a ${rise}/12 pitch.`);
  return found;
}

function units(amount: number, perUnit: number): number {
  if (amount <= 0) return 0;
  if (perUnit <= 0) throw new PricingError("Coverage must be more than zero.");
  return Math.ceil(amount / perUnit - 1e-9);
}

export function roundToDollar(cents: number): number {
  return Math.round(cents / 100) * 100;
}

export function wasteRateFor(settings: PricingSettings, pitch: string): number {
  return band(settings.wasteByPitch, riseOf(pitch)).rate;
}

/** Resolves a role to one price-list item. Generic = cheapest item whose description has every word. */
export function resolveItem(choice: ItemChoice, priceList: readonly PriceItem[]): PriceItem | null {
  if ("itemNumber" in choice) return priceList.find((i) => i.itemNumber === choice.itemNumber) ?? null;
  const words = choice.cheapestMatching.map((w) => w.toLowerCase());
  const matches = priceList.filter((i) => words.every((w) => i.description.toLowerCase().includes(w)));
  if (matches.length === 0) return null;
  return matches.reduce((best, item) =>
    item.unitCents < best.unitCents || (item.unitCents === best.unitCents && item.itemNumber < best.itemNumber)
      ? item
      : best,
  );
}

export function assertGp(settings: PricingSettings, gp: number): void {
  if (!Number.isFinite(gp) || gp >= 1) throw new PricingError("Gross profit has to be under 100%.");
  if (gp + 1e-9 < settings.gpFloor) {
    throw new PricingError(`Gross profit can't be under ${Math.round(settings.gpFloor * 100)}%.`);
  }
  const share = settings.marginBasis === "stacked" ? settings.commissionRate + settings.overrideRate + gp : gp;
  if (share >= 1) throw new PricingError("Commission, override and gross profit add up to 100% or more.");
}

/** How much of each role the roof needs, before rounding to whole units. */
type Amounts = {
  orderSquares: number;
  perimeterFt: number;
  capFt: number;
  ventFt: number;
  iceSqft: number;
  penetrations: number;
};

function amountsFor(m: RoofMeasurement, settings: PricingSettings): Amounts {
  if (!(m.squares > 0)) throw new PricingError("The roof needs a measurement before it can be priced.");
  const waste = m.wasteRate ?? wasteRateFor(settings, m.pitch);
  const r = settings.rules;
  const penetrations = m.penetrations ?? r.pipeBoots;
  return {
    orderSquares: Math.round(m.squares * (1 + waste) * 100) / 100,
    perimeterFt: m.eaveFt + m.rakeFt,
    capFt: m.ridgeFt + m.hipFt,
    // Vent goes on ridges only; hips get cap but no vent.
    ventFt: m.ridgeFt,
    iceSqft:
      (r.iceWaterAtEaves ? m.eaveFt * r.iceWaterEaveWidthFt : 0) +
      m.valleyFt * r.iceWaterValleyWidthFt +
      penetrations * r.iceWaterSqftPerPenetration,
    penetrations,
  };
}

/**
 * What one unit of an item covers, read from its supplier description, so a GAF 25 LF ridge
 * bundle and a Malarkey 31 LF one each order right: "31LF", "116'4\"", "4'" for feet;
 * "10SQ", "2SQ" for rolls. Null when the description doesn't say (then settings decide).
 */
export function coverageFromDescription(role: MaterialRole, description: string): number | null {
  const d = description.toUpperCase();
  const num = (v: string | undefined) => (v === undefined ? NaN : Number(v));
  const positive = (n: number) => (Number.isFinite(n) && n > 0 ? n : null);
  const feet = (): number | null => {
    const lf = /(\d+(?:\.\d+)?)\s*LF\b/.exec(d);
    if (lf) return positive(num(lf[1]));
    const ftIn = /(\d+(?:\.\d+)?)\s*'\s*(?:(\d+(?:\.\d+)?)\s*")?/.exec(d);
    if (ftIn) return positive(num(ftIn[1]) + (ftIn[2] === undefined ? 0 : num(ftIn[2]) / 12));
    return null;
  };
  const squares = (): number | null => {
    const sq = /(\d+(?:\.\d+)?)\s*SQ\b/.exec(d);
    return sq ? positive(num(sq[1])) : null;
  };
  switch (role) {
    case "starter":
    case "hipRidge":
    case "ridgeVent":
      return feet();
    case "underlayment":
      return squares();
    case "iceWater": {
      const sq = squares();
      return sq === null ? null : sq * 100;
    }
    default:
      return null;
  }
}

/** Quantities for every material role, using the settings' coverage. Shared by quotes and tests. */
export function takeoff(
  m: RoofMeasurement,
  settings: PricingSettings,
): Record<MaterialRole, number> & { orderSquares: number } {
  const a = amountsFor(m, settings);
  const c = settings.coverage;
  return {
    orderSquares: a.orderSquares,
    field: units(a.orderSquares, c.fieldSquaresPerUnit),
    starter: units(a.perimeterFt, c.starterFtPerUnit),
    hipRidge: units(a.capFt, c.hipRidgeFtPerUnit),
    underlayment: units(a.orderSquares, c.underlaymentSquaresPerUnit),
    iceWater: units(a.iceSqft, c.iceWaterSqftPerUnit),
    dripEdge: units(a.perimeterFt, c.dripEdgeFtPerUnit),
    ridgeVent: units(a.ventFt, c.ridgeVentFtPerUnit),
    nails: units(a.orderSquares, c.nailsSquaresPerUnit),
    pipeBoot: a.penetrations,
    sealant: settings.rules.sealantPerJob,
    paint: settings.rules.paintPerJob,
    decking: m.deckingSheets ?? 0,
  };
}

/** The amount each description-sized role covers, so the item's own coverage can re-count it. */
function amountForRole(role: MaterialRole, a: Amounts): number | null {
  switch (role) {
    case "starter":
      return a.perimeterFt;
    case "hipRidge":
      return a.capFt;
    case "ridgeVent":
      return a.ventFt;
    case "underlayment":
      return a.orderSquares;
    case "iceWater":
      return a.iceSqft;
    default:
      return null;
  }
}

export function laborCents(m: RoofMeasurement, settings: PricingSettings): number {
  const l = settings.labor;
  const extraLayers = Math.max(0, (m.layers ?? 1) - 1);
  const deadValleys = m.deadValleys ?? (m.valleyFt > 0 ? 1 : 0);
  return (
    Math.round(m.squares * band(l.perSquareByPitch, riseOf(m.pitch)).cents) +
    Math.round((m.eaveFt + m.rakeFt) * l.dripEdgePerFtCents) +
    Math.round(m.ridgeFt * l.ridgeVentPerFtCents) +
    Math.round((m.counterFlashingFt ?? 0) * l.counterFlashingPerFtCents) +
    (m.deckingSheets ?? 0) * l.deckingPerSheetCents +
    deadValleys * l.deadValleyEachCents +
    Math.round(extraLayers * m.squares * l.extraLayerPerSquareCents)
  );
}

/** Prices one shingle option. Missing price-list items are errors, never silent placeholders. */
export function quoteOption(
  m: RoofMeasurement,
  option: ShingleOption,
  priceList: readonly PriceItem[],
  settings: PricingSettings,
  gp = settings.gpTarget,
): OptionQuote {
  assertGp(settings, gp);
  const quantities = takeoff(m, settings);
  const amounts = amountsFor(m, settings);
  const problems: string[] = [];
  const materialLines: MaterialLine[] = [];
  for (const role of MATERIAL_ROLES) {
    if (quantities[role] === 0) continue;
    const item = resolveItem(option.items[role], priceList);
    if (item === null) {
      problems.push(`${option.label}: no price-list item for ${role}.`);
      continue;
    }
    const perUnit = coverageFromDescription(role, item.description);
    const amount = amountForRole(role, amounts);
    const quantity = perUnit !== null && amount !== null ? units(amount, perUnit) : quantities[role];
    materialLines.push({
      role,
      itemNumber: item.itemNumber,
      description: item.description,
      quantity,
      uom: item.uom,
      unitCents: item.unitCents,
      extendedCents: quantity * item.unitCents,
    });
  }
  if (problems.length > 0) throw new PricingError(problems[0] ?? "Missing price-list items.", problems);

  const materialCents = materialLines.reduce((sum, line) => sum + line.extendedCents, 0);
  const taxCents = Math.round(materialCents * settings.materialTaxRate);
  const labor = laborCents(m, settings);
  const directCents =
    materialCents + taxCents + settings.deliveryCents + labor + settings.dumpCents + settings.projectManagementCents;
  const divisor =
    settings.marginBasis === "stacked" ? 1 - settings.commissionRate - settings.overrideRate - gp : 1 - gp;
  const priceCents = roundToDollar(directCents / divisor);
  const commissionCents = Math.round(priceCents * settings.commissionRate);
  const overrideCents = Math.round(priceCents * settings.overrideRate);
  const financePriceCents = roundToDollar(priceCents * settings.financeFactor);
  return {
    key: option.key,
    label: option.label,
    warranty: option.warranty,
    marginBasis: settings.marginBasis,
    gp,
    orderSquares: quantities.orderSquares,
    materialLines,
    materialCents,
    taxCents,
    deliveryCents: settings.deliveryCents,
    laborCents: labor,
    dumpCents: settings.dumpCents,
    projectManagementCents: settings.projectManagementCents,
    directCents,
    priceCents,
    commissionCents,
    overrideCents,
    gpCents: priceCents - directCents - commissionCents - overrideCents,
    depositCents: roundToDollar(priceCents * settings.depositRate),
    financePriceCents,
    financeDownCents: roundToDollar(financePriceCents * settings.financeDownRate),
  };
}

/** Prices every option the contractor offers (two by default). */
export function quoteRoof(
  m: RoofMeasurement,
  options: readonly ShingleOption[],
  priceList: readonly PriceItem[],
  settings: PricingSettings,
  gp = settings.gpTarget,
): OptionQuote[] {
  if (options.length === 0) throw new PricingError("Set up at least one shingle option first.");
  return options.map((o) => quoteOption(m, o, priceList, settings, gp));
}

/** Starting settings for a new contractor, from the prototype. Every value is editable. */
export const DEFAULT_PRICING_SETTINGS: PricingSettings = {
  coverage: {
    fieldSquaresPerUnit: 1,
    starterFtPerUnit: 116,
    hipRidgeFtPerUnit: 20,
    underlaymentSquaresPerUnit: 10,
    iceWaterSqftPerUnit: 200,
    dripEdgeFtPerUnit: 10,
    ridgeVentFtPerUnit: 4,
    nailsSquaresPerUnit: 18,
  },
  rules: {
    iceWaterAtEaves: false,
    iceWaterEaveWidthFt: 3,
    iceWaterValleyWidthFt: 3,
    iceWaterSqftPerPenetration: 9,
    pipeBoots: 3,
    sealantPerJob: 1,
    paintPerJob: 1,
  },
  labor: {
    perSquareByPitch: [
      { maxRise: 8, cents: 9_000 },
      { maxRise: 10, cents: 9_500 },
      { maxRise: null, cents: 10_000 },
    ],
    dripEdgePerFtCents: 70,
    ridgeVentPerFtCents: 150,
    counterFlashingPerFtCents: 700,
    deckingPerSheetCents: 2_500,
    deadValleyEachCents: 20_000,
    extraLayerPerSquareCents: 1_000,
  },
  deliveryCents: 17_500,
  dumpCents: 25_000,
  projectManagementCents: 30_000,
  materialTaxRate: 0.0925,
  commissionRate: 0.1,
  overrideRate: 0.03,
  gpTarget: 0.49,
  gpFloor: 0.3,
  marginBasis: "stacked",
  depositRate: 0.3,
  financeFactor: 1.12,
  financeDownRate: 0.1,
  wasteByPitch: [
    { maxRise: 7, rate: 0.12 },
    { maxRise: null, rate: 0.15 },
  ],
};

/**
 * Everything wrong with a contractor's pricing settings, in plain words. Empty means safe to
 * save. Ranges are wide enough for any real roofing business and catch typos like 490%.
 */
export function pricingProblems(s: PricingSettings): string[] {
  const p: string[] = [];
  const pct = (n: number) => `${Math.round(n * 1000) / 10}%`;
  const within = (v: number, lo: number, hi: number) => Number.isFinite(v) && v >= lo && v <= hi;
  if (!within(s.gpTarget, 0.05, 0.8)) p.push("Gross profit target must be between 5% and 80%.");
  if (!within(s.gpFloor, 0, 0.8)) p.push("Lowest gross profit must be between 0% and 80%.");
  else if (s.gpFloor > s.gpTarget) p.push("Lowest gross profit can't be above the target.");
  if (!within(s.commissionRate, 0, 0.3)) p.push("Commission must be between 0% and 30%.");
  if (!within(s.overrideRate, 0, 0.2)) p.push("Override must be between 0% and 20%.");
  if (s.marginBasis !== "stacked" && s.marginBasis !== "straight") p.push("Pick how margin is figured.");
  if (s.marginBasis === "stacked" && s.commissionRate + s.overrideRate + s.gpTarget >= 0.95) {
    p.push(
      `Commission (${pct(s.commissionRate)}), override (${pct(s.overrideRate)}) and gross profit (${pct(s.gpTarget)}) leave too little to cover costs.`,
    );
  }
  if (!within(s.materialTaxRate, 0, 0.15)) p.push("Material tax must be between 0% and 15%.");
  if (!within(s.depositRate, 0, 1)) p.push("Deposit must be between 0% and 100%.");
  if (!within(s.financeDownRate, 0, 0.99)) p.push("Finance down payment must be between 0% and 99%.");
  if (!within(s.financeFactor, 1, 1.5)) p.push("Finance price increase must be between 0% and 50%.");
  for (const [label, v] of [
    ["Delivery", s.deliveryCents],
    ["Dump", s.dumpCents],
    ["Project management", s.projectManagementCents],
  ] as const) {
    if (!Number.isInteger(v) || !within(v, 0, 1_000_000)) p.push(`${label} must be between $0 and $10,000.`);
  }
  const bandsOk = <T extends { maxRise: number | null }>(bands: T[], name: string) => {
    if (bands.length === 0 || bands[bands.length - 1]?.maxRise !== null) {
      p.push(`${name} needs a last row for steeper roofs.`);
      return;
    }
    let prev = -1;
    for (const b of bands.slice(0, -1)) {
      if (b.maxRise === null || !Number.isInteger(b.maxRise) || b.maxRise <= prev || b.maxRise > 24) {
        p.push(`${name} pitch steps must go up, like 7/12 then 10/12.`);
        return;
      }
      prev = b.maxRise;
    }
  };
  bandsOk(s.labor.perSquareByPitch, "Labor");
  if (s.labor.perSquareByPitch.some((b) => !Number.isInteger(b.cents) || !within(b.cents, 1_000, 100_000))) {
    p.push("Labor per square must be between $10 and $1,000.");
  }
  bandsOk(s.wasteByPitch, "Waste");
  if (s.wasteByPitch.some((b) => !within(b.rate, 0, 0.5))) p.push("Waste must be between 0% and 50%.");
  if (!Number.isInteger(s.rules.pipeBoots) || !within(s.rules.pipeBoots, 0, 20)) p.push("Pipe boots must be 0 to 20.");
  if (!within(s.rules.iceWaterSqftPerPenetration, 0, 50)) p.push("Ice and water per pipe must be 0 to 50 sq ft.");
  if (!within(s.rules.iceWaterEaveWidthFt, 0, 10) || !within(s.rules.iceWaterValleyWidthFt, 0, 10)) {
    p.push("Ice and water widths must be 0 to 10 ft.");
  }
  for (const v of [
    s.labor.dripEdgePerFtCents,
    s.labor.ridgeVentPerFtCents,
    s.labor.counterFlashingPerFtCents,
    s.labor.deckingPerSheetCents,
    s.labor.deadValleyEachCents,
    s.labor.extraLayerPerSquareCents,
  ]) {
    if (!Number.isInteger(v) || !within(v, 0, 500_000)) {
      p.push("Extra labor charges must be between $0 and $5,000.");
      break;
    }
  }
  return p;
}

/** What selling an option at a different price does to commission, override and profit. */
export type PriceCheck = {
  priceCents: number;
  listPriceCents: number;
  commissionCents: number;
  overrideCents: number;
  gpCents: number;
  /** Profit share the floor is measured on (after commission and override when stacked). */
  marginRate: number;
  /** The lowest whole-dollar price that still meets the profit floor. */
  floorPriceCents: number;
  belowFloor: boolean;
};

type MarginSettings = Pick<PricingSettings, "commissionRate" | "overrideRate" | "gpFloor" | "marginBasis">;

function marginAt(directCents: number, priceCents: number, s: MarginSettings): number {
  const commission = Math.round(priceCents * s.commissionRate);
  const override = Math.round(priceCents * s.overrideRate);
  const kept =
    s.marginBasis === "stacked" ? priceCents - directCents - commission - override : priceCents - directCents;
  return kept / priceCents;
}

/**
 * Checks a selling price for a quoted option against the quote's own frozen settings. Commission and
 * override follow the price; the floor price is the cheapest whole dollar that keeps the floor margin.
 */
export function checkPrice(
  option: Pick<OptionQuote, "directCents" | "priceCents">,
  settings: MarginSettings,
  priceCents: number,
): PriceCheck {
  if (!Number.isInteger(priceCents) || priceCents <= 0) throw new PricingError("The price has to be more than zero.");
  const share = settings.marginBasis === "stacked" ? settings.commissionRate + settings.overrideRate : 0;
  let floor = roundToDollar(Math.ceil(option.directCents / (1 - share - settings.gpFloor)));
  while (marginAt(option.directCents, floor, settings) + 1e-9 < settings.gpFloor) floor += 100;
  while (floor > 100 && marginAt(option.directCents, floor - 100, settings) + 1e-9 >= settings.gpFloor) floor -= 100;
  const commissionCents = Math.round(priceCents * settings.commissionRate);
  const overrideCents = Math.round(priceCents * settings.overrideRate);
  return {
    priceCents,
    listPriceCents: option.priceCents,
    commissionCents,
    overrideCents,
    gpCents: priceCents - option.directCents - commissionCents - overrideCents,
    marginRate: marginAt(option.directCents, priceCents, settings),
    floorPriceCents: floor,
    belowFloor: marginAt(option.directCents, priceCents, settings) + 1e-9 < settings.gpFloor,
  };
}
