/**
 * Where the demo books' history comes from: this program, and nothing else.
 *
 * `history.json` is `renderHistory(generateHistory())`, byte for byte —
 * `tests/scripts/demo-history.test.ts` holds the committed file to that. Every
 * figure in it is drawn below, from a seeded generator and the parameters this
 * file names: prices, costs and short days chosen to look like a small fleet's
 * first months. None of it is copied, scaled or reordered from anybody's books.
 *
 * Nothing here reads a file, a clock, a database or `Math.random`, and nothing
 * is imported: the same source gives the same history on every machine. To
 * change the history, change a parameter or the seed, then run
 * `pnpm --filter @mtm/services run demo:history` and commit both files.
 *
 * `plan.ts` is what reads the result and turns it into dated records.
 */

// ------------------------------------------------------------ What is written

/** A category `plan.ts` knows how to book. A purchase is a motorcycle's `price`. */
type GeneratedCategory =
  | "REPAIR"
  | "PARTS"
  | "MAINTENANCE"
  | "ADMINISTRATIVE"
  | "INSURANCE"
  | "FUEL"
  | "EQUIPMENT"
  | "LABOUR"
  | "EXCEPTIONAL"
  | "OTHER";

interface GeneratedMotorcycle {
  readonly number: number;
  readonly acquiredOffset: number;
  readonly inServiceOffset: number;
  readonly price: number;
}

/** `[dayOffset, motorcycleNumber, shareInPercent]`: 100 is a full day. */
type GeneratedTaking = readonly [offset: number, motorcycle: number, share: number];

interface GeneratedExpense {
  readonly offset: number;
  readonly category: GeneratedCategory;
  /** Fleet number, or null for a general cost. */
  readonly motorcycle: number | null;
  readonly amount: number;
}

interface GeneratedContribution {
  readonly offset: number;
  /** Index of the partner, in a stable order of the seeded partner accounts. */
  readonly partner: number;
  readonly amount: number;
}

/** The file's shape, key for key in the order it is written. */
export interface GeneratedHistory {
  readonly weekdayOfDayZero: number;
  readonly spanDays: number;
  readonly fleet: readonly GeneratedMotorcycle[];
  readonly takings: readonly GeneratedTaking[];
  readonly expenses: readonly GeneratedExpense[];
  readonly contributions: readonly GeneratedContribution[];
}

// ------------------------------------------------------------- The parameters

/** The whole of the randomness: change it and every figure moves. */
const SEED = 0x2026_1226;

/** Forty weeks, about nine months. */
const SPAN_DAYS = 280;
/** Day zero is a Thursday (0 is Sunday). */
const WEEKDAY_OF_DAY_ZERO = 4;

/**
 * The terms the history is written against: a Monday-to-Friday week, a full
 * day's takings and the part of one set aside for upkeep. They decide what a
 * share of a day is worth, so what each account can afford on a given day. The
 * test holds them to the terms the demo is replayed under.
 */
export const WRITTEN_AGAINST = {
  workingDays: [1, 2, 3, 4, 5],
  dailyTarget: 6000,
  maintenanceShare: 1000,
} as const;

/** An inclusive range of whole numbers, drawn in steps. */
interface Range {
  readonly min: number;
  readonly max: number;
  readonly step: number;
}
const range = (min: number, max: number, step = 1): Range => ({ min, max, step });

const FLEET = {
  size: 6,
  /** The first purchase, days after day zero: the partners' money comes first. */
  firstPurchaseOn: range(3, 6),
  /** Days from one purchase to the next. */
  purchaseEvery: range(27, 41),
  /** Days from a purchase to the first day ridden: plates, papers, a rider found. */
  daysToService: range(2, 6),
  /** A new 125 cc motorcycle, bargained to the thousand. */
  price: range(565_000, 735_000, 1000),
} as const;

/** What putting a motorcycle on the road costs, paid between purchase and first ride. */
const LAUNCH_COSTS: readonly { readonly category: GeneratedCategory; readonly amount: Range }[] = [
  { category: "ADMINISTRATIVE", amount: range(22_000, 38_000, 500) },
  { category: "INSURANCE", amount: range(28_000, 46_000, 500) },
  { category: "EQUIPMENT", amount: range(9000, 19_000, 500) },
];

const CAPITAL = {
  partners: 3,
  /** Days before a purchase that the money for it arrives. */
  leadDays: range(1, 3),
  /** What the cash box keeps once a purchase and its launch costs are paid. */
  float: 75_000,
  /** Partners send what is missing, rounded up to the ten thousand. */
  roundedTo: 10_000,
  /** From this sum up, two partners share it. */
  sharedFrom: 400_000,
  /** The first partner's part of a shared sum, in percent. */
  firstPart: range(40, 60, 5),
} as const;

/**
 * A working day, per motorcycle in service. Probabilities are out of one. Only
 * a day that fell short is written down: a day the history does not mention is
 * a full one, which the replay supplies.
 */
const DAY = {
  /** Rain, for the whole fleet; each motorcycle is then short this often. */
  rain: 0.05,
  rainReaches: 0.8,
  rainShare: range(55, 90, 5),
  breakdown: 0.012,
  /** Half of the breakdowns stop the day outright. */
  breakdownStopsTheDay: 0.5,
  breakdownShare: range(20, 60, 5),
  riderAway: 0.012,
  riderAwayAllDay: 0.6,
  /** A note for a rest day, which nobody owes: the replay drops it. */
  restDayNoted: 0.012,
  restDayShare: range(50, 100, 10),
  /** A ride noted between purchase and first day of service: dropped as well. */
  trialRideNoted: 0.5,
  trialRideShare: range(50, 100, 10),
} as const;

/** Upkeep, counted in days ridden. The first two are paid from the maintenance fund. */
const UPKEEP = {
  repair: range(5000, 24_000, 500),
  /** A repair the fund cannot pay this much of is left to the rider. */
  smallestRepair: 2000,
  serviceEvery: range(30, 40),
  service: range(3500, 6500, 500),
  partsEvery: range(55, 80),
  parts: range(4000, 16_000, 500),
  labourWithParts: 0.4,
  labour: range(1500, 4500, 500),
} as const;

/** Costs of the fleet as a whole. */
const GENERAL = {
  /** Fuel for an errand, on a working day. */
  fuel: 0.02,
  fuelCost: range(1500, 3500, 500),
  sundryEvery: range(30, 45),
  sundry: range(1000, 5000, 500),
  /** One administrative cost of the business itself. */
  licenceOn: range(95, 150),
  licence: range(15_000, 30_000, 500),
  /** Two one-off costs, each of a motorcycle in service by then. */
  exceptionalOn: [range(140, 185), range(200, 260)],
  exceptional: range(12_000, 35_000, 500),
} as const;

// ------------------------------------------------------------- The generator

/**
 * Mulberry32: thirty-two bits of state, integer arithmetic, one division.
 * Small enough to read, and the same sequence wherever it runs.
 */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = state;
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** What a share of a full day brings in, as `plan.ts` works it out. */
function amountFor(share: number): number {
  return Math.round((WRITTEN_AGAINST.dailyTarget * share) / 100 / 100) * 100;
}

/**
 * The history: a fleet bought one motorcycle at a time, paid for by its
 * partners and then more and more by its own takings.
 *
 * The two accounts are added up as the days are written, by the rules the
 * books keep — a full day feeds the maintenance fund, a short one does not;
 * repairs and services are paid from the fund, everything else from the cash
 * box — so that capital arrives before a purchase needs it and the fund is
 * never asked for more than it holds. A set of parameters that cannot be
 * afforded stops here, not in the replay.
 */
export function generateHistory(seed: number = SEED): GeneratedHistory {
  const random = mulberry32(seed);
  const draw = ({ min, max, step }: Range) =>
    min + Math.floor(random() * (Math.floor((max - min) / step) + 1)) * step;
  const chance = (probability: number) => random() < probability;
  const isWorkingDay = (offset: number) =>
    (WRITTEN_AGAINST.workingDays as readonly number[]).includes((WEEKDAY_OF_DAY_ZERO + offset) % 7);

  // The fleet first: when each motorcycle is bought, what it costs to put on
  // the road, and when the money for it is asked of the partners.
  let nextPurchase = draw(FLEET.firstPurchaseOn);
  const fleet = Array.from({ length: FLEET.size }, (_, index) => {
    const acquiredOffset = nextPurchase;
    const inServiceOffset = acquiredOffset + draw(FLEET.daysToService);
    nextPurchase += draw(FLEET.purchaseEvery);
    const price = draw(FLEET.price);
    const launch = LAUNCH_COSTS.map(({ category, amount }) => ({
      offset: acquiredOffset + draw(range(0, inServiceOffset - acquiredOffset)),
      category,
      amount: draw(amount),
    }));
    return {
      number: index + 1,
      acquiredOffset,
      inServiceOffset,
      price,
      launch,
      fundedOffset: acquiredOffset - draw(CAPITAL.leadDays),
      trialRideOffset: chance(DAY.trialRideNoted)
        ? acquiredOffset + draw(range(0, inServiceOffset - acquiredOffset - 1))
        : null,
      daysToService: draw(UPKEEP.serviceEvery),
      daysToParts: draw(UPKEEP.partsEvery),
    };
  });

  const licenceOffset = draw(GENERAL.licenceOn);
  const exceptionalOffsets = GENERAL.exceptionalOn.map(draw);
  let daysToSundry = draw(GENERAL.sundryEvery);

  const takings: GeneratedTaking[] = [];
  const expenses: GeneratedExpense[] = [];
  const contributions: GeneratedContribution[] = [];
  let cash = 0;
  let fund = 0;
  const spend = (expense: GeneratedExpense) => {
    expenses.push(expense);
    if (expense.category === "REPAIR" || expense.category === "MAINTENANCE") fund -= expense.amount;
    else cash -= expense.amount;
  };

  for (let offset = 0; offset < SPAN_DAYS; offset += 1) {
    // Capital: what the coming purchase needs beyond what the cash box holds.
    for (const bike of fleet) {
      if (bike.fundedOffset !== offset) continue;
      const launchCosts = bike.launch.reduce((sum, cost) => sum + cost.amount, 0);
      const missing = bike.price + launchCosts + CAPITAL.float - cash;
      if (missing <= 0) continue;
      const sum = Math.ceil(missing / CAPITAL.roundedTo) * CAPITAL.roundedTo;
      const partner = Math.floor(random() * CAPITAL.partners);
      if (sum < CAPITAL.sharedFrom) {
        contributions.push({ offset, partner, amount: sum });
        continue;
      }
      const first =
        Math.round((sum * draw(CAPITAL.firstPart)) / 100 / CAPITAL.roundedTo) * CAPITAL.roundedTo;
      const other =
        (partner + 1 + Math.floor(random() * (CAPITAL.partners - 1))) % CAPITAL.partners;
      contributions.push({ offset, partner, amount: first });
      // The second transfer lands the same day or the next, never after the purchase.
      contributions.push({
        offset: Math.min(offset + draw(range(0, 1)), bike.acquiredOffset),
        partner: other,
        amount: sum - first,
      });
    }
    for (const contribution of contributions) {
      if (contribution.offset === offset) cash += contribution.amount;
    }

    // The purchase itself is the motorcycle's price: `plan.ts` books it.
    for (const bike of fleet) {
      if (bike.acquiredOffset === offset) cash -= bike.price;
      for (const cost of bike.launch) {
        if (cost.offset === offset) spend({ ...cost, motorcycle: bike.number });
      }
    }

    const working = isWorkingDay(offset);
    const rain = working && chance(DAY.rain);
    for (const bike of fleet) {
      if (offset < bike.inServiceOffset) {
        if (offset === bike.trialRideOffset) {
          takings.push([offset, bike.number, draw(DAY.trialRideShare)]);
        }
        continue;
      }
      if (!working) {
        if (chance(DAY.restDayNoted)) takings.push([offset, bike.number, draw(DAY.restDayShare)]);
        continue;
      }

      let share = 100;
      let brokeDown = false;
      if (chance(DAY.breakdown)) {
        brokeDown = true;
        share = chance(DAY.breakdownStopsTheDay) ? 0 : draw(DAY.breakdownShare);
      } else if (chance(DAY.riderAway)) {
        share = chance(DAY.riderAwayAllDay) ? 0 : 50;
      } else if (rain && chance(DAY.rainReaches)) {
        share = draw(DAY.rainShare);
      }
      if (share < 100) takings.push([offset, bike.number, share]);

      const amount = amountFor(share);
      if (amount >= WRITTEN_AGAINST.dailyTarget) {
        cash += amount - WRITTEN_AGAINST.maintenanceShare;
        fund += WRITTEN_AGAINST.maintenanceShare;
      } else {
        cash += amount;
      }

      if (brokeDown) {
        const affordable = Math.floor(fund / UPKEEP.repair.step) * UPKEEP.repair.step;
        const cost = Math.min(draw(UPKEEP.repair), affordable);
        if (cost >= UPKEEP.smallestRepair) {
          spend({ offset, category: "REPAIR", motorcycle: bike.number, amount: cost });
        }
      }
      bike.daysToService -= 1;
      if (bike.daysToService <= 0) {
        const cost = draw(UPKEEP.service);
        // A service the fund cannot pay yet waits for the next day ridden.
        if (cost <= fund) {
          spend({ offset, category: "MAINTENANCE", motorcycle: bike.number, amount: cost });
          bike.daysToService = draw(UPKEEP.serviceEvery);
        }
      }
      bike.daysToParts -= 1;
      if (bike.daysToParts <= 0) {
        spend({ offset, category: "PARTS", motorcycle: bike.number, amount: draw(UPKEEP.parts) });
        if (chance(UPKEEP.labourWithParts)) {
          spend({
            offset,
            category: "LABOUR",
            motorcycle: bike.number,
            amount: draw(UPKEEP.labour),
          });
        }
        bike.daysToParts = draw(UPKEEP.partsEvery);
      }
    }

    // The fleet's own costs start with its first day on the road.
    const riding = fleet.some((bike) => bike.inServiceOffset <= offset);
    if (riding && working && chance(GENERAL.fuel)) {
      spend({ offset, category: "FUEL", motorcycle: null, amount: draw(GENERAL.fuelCost) });
    }
    if (riding) daysToSundry -= 1;
    if (daysToSundry <= 0) {
      spend({ offset, category: "OTHER", motorcycle: null, amount: draw(GENERAL.sundry) });
      daysToSundry = draw(GENERAL.sundryEvery);
    }
    if (offset === licenceOffset) {
      spend({
        offset,
        category: "ADMINISTRATIVE",
        motorcycle: null,
        amount: draw(GENERAL.licence),
      });
    }
    if (exceptionalOffsets.includes(offset)) {
      const inService = fleet.filter((bike) => bike.inServiceOffset <= offset);
      const bike = inService[Math.floor(random() * inService.length)];
      spend({
        offset,
        category: "EXCEPTIONAL",
        motorcycle: bike?.number ?? null,
        amount: draw(GENERAL.exceptional),
      });
    }

    if (cash < 0 || fund < 0) {
      throw new Error(
        `These parameters overdraw an account on day ${offset}: cash ${cash}, maintenance fund ${fund}`,
      );
    }
  }

  return {
    weekdayOfDayZero: WEEKDAY_OF_DAY_ZERO,
    spanDays: SPAN_DAYS,
    fleet: fleet.map(({ number, acquiredOffset, inServiceOffset, price }) => ({
      number,
      acquiredOffset,
      inServiceOffset,
      price,
    })),
    takings,
    expenses,
    // A shared sum's second transfer may be dated the day after the next
    // purchase's first: oldest first, as a reader expects.
    contributions: contributions.toSorted((a, b) => a.offset - b.offset),
  };
}

// ------------------------------------------------------------------- The file

/**
 * The history as the committed file spells it: one record a line, the way the
 * formatter leaves it, so a regenerated file is not reformatted on commit.
 */
export function renderHistory(history: GeneratedHistory): string {
  const record = (fields: object) =>
    `{ ${Object.entries(fields)
      .map(([key, value]) => `${JSON.stringify(key)}: ${JSON.stringify(value)}`)
      .join(", ")} }`;
  const list = (lines: readonly string[]) =>
    lines.length === 0 ? "[]" : `[\n${lines.map((line) => `    ${line}`).join(",\n")}\n  ]`;
  return [
    "{",
    `  "weekdayOfDayZero": ${history.weekdayOfDayZero},`,
    `  "spanDays": ${history.spanDays},`,
    `  "fleet": ${list(history.fleet.map(record))},`,
    `  "takings": ${list(history.takings.map((taking) => `[${taking.join(", ")}]`))},`,
    `  "expenses": ${list(history.expenses.map(record))},`,
    `  "contributions": ${list(history.contributions.map(record))}`,
    "}",
    "",
  ].join("\n");
}
