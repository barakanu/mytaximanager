/**
 * The pure half of the demo books: how the invented history in
 * `history.json` becomes dated records. No figure in it comes from a real
 * fleet's books: it was written to look like a small fleet's first months. `write.ts` is the other half, and does
 * nothing but write this plan through the services.
 *
 * Nothing here reads a clock, a file or a database, and nothing draws a random
 * number: the same history replayed on the same day gives the same plan. That
 * is what lets `tests/scripts/demo-plan.test.ts` judge the books before a row
 * is written — in particular that neither account ends a day overdrawn, which
 * the services do not check and the script therefore has to.
 */
import {
  Account,
  type BusinessDay,
  type DraftLedgerEntry,
  ExpenseCategory,
  RevenueType,
  ShortfallReason,
  type Weekday,
  addDays,
  dayOfWeek,
  draftContributionEntry,
  draftExpenseEntry,
  draftLoanEntry,
  draftRepaymentEntry,
  draftRevenueEntries,
  draftTransferEntries,
  isWorkingDay,
  loanCashFlow,
  prepareRevenue,
  workingDaysBetween,
} from "@mtm/domain";
import committed from "./history.json";

// ---------------------------------------------------------------- The history

/**
 * A category the history may carry. A purchase is `fleet[].price`, not an
 * expense, and the services refuse a driver advance booked as one.
 */
type HistoryCategory = Exclude<ExpenseCategory, "ACQUISITION" | "DRIVER_ADVANCE">;

interface HistoryMotorcycle {
  readonly number: number;
  readonly acquiredOffset: number;
  readonly inServiceOffset: number;
  readonly price: number;
}

interface HistoryTaking {
  readonly offset: number;
  readonly motorcycle: number;
  /** Share of a usual day, in percent: 100 is a full day. */
  readonly share: number;
}

interface HistoryExpense {
  readonly offset: number;
  readonly category: HistoryCategory;
  /** Fleet number, or null for a general cost. */
  readonly motorcycle: number | null;
  readonly amount: number;
}

interface HistoryContribution {
  readonly offset: number;
  /** Index of the partner, in a stable order of the seeded partner accounts. */
  readonly partner: number;
  readonly amount: number;
}

/** Days are offsets from day zero; only its weekday is known. */
export interface DemoHistory {
  readonly weekdayOfDayZero: Weekday;
  readonly spanDays: number;
  readonly fleet: readonly HistoryMotorcycle[];
  readonly takings: readonly HistoryTaking[];
  readonly expenses: readonly HistoryExpense[];
  readonly contributions: readonly HistoryContribution[];
}

/**
 * `history.json` as it is committed: a taking is `[dayOffset,
 * motorcycleNumber, shareInPercent]`, which is a third of the size.
 */
interface HistoryFile extends Omit<DemoHistory, "takings"> {
  readonly takings: readonly (readonly [offset: number, motorcycle: number, share: number])[];
}

/**
 * The committed history with its takings named.
 *
 * Nothing is checked here. The file is committed, not typed by anyone at run
 * time: `tests/scripts/demo-plan.test.ts` holds it to what the replay needs — offsets
 * inside the span, one record per motorcycle and day, categories the services
 * accept — so a regenerated file fails `pnpm check`, not a developer's morning.
 */
function readHistory(file: HistoryFile): DemoHistory {
  return {
    ...file,
    takings: file.takings.map(([offset, motorcycle, share]) => ({ offset, motorcycle, share })),
  };
}

/** The history these books replay. JSON knows no tuple and no enum: the cast is what that test earns. */
export const HISTORY: DemoHistory = readHistory(committed as unknown as HistoryFile);

// --------------------------------------------------------------- The calendar

export interface ReplayCalendar {
  /** The day the history's last offset lands on: yesterday at the latest. */
  readonly end: BusinessDay;
  readonly dayAt: (offset: number) => BusinessDay;
  /** A day counted back from the end, for what the history does not date. */
  readonly beforeEnd: (days: number) => BusinessDay;
}

/**
 * Lays the history just before today without moving its weekdays.
 *
 * The end is the latest day up to yesterday that falls on the weekday of the
 * history's last offset, so a day that was not worked then is not worked now,
 * and nothing replayed is dated ahead of the fleet's calendar.
 */
export function replayCalendar(history: DemoHistory, today: BusinessDay): ReplayCalendar {
  const lastWeekday = (history.weekdayOfDayZero + history.spanDays - 1) % 7;
  let end = addDays(today, -1);
  while (dayOfWeek(end) !== lastWeekday) end = addDays(end, -1);
  return {
    end,
    dayAt: (offset) => addDays(end, offset - (history.spanDays - 1)),
    beforeEnd: (days) => addDays(end, -days),
  };
}

// -------------------------------------------------------------------- Takings

/** What the fleet's terms say of a day's takings. */
export interface ReplayTerms {
  readonly workingDays: readonly Weekday[];
  readonly dailyTarget: number;
  readonly maintenanceShare: number;
}

/** The reasons a short day is given, in turn. */
export const SHORTFALL_REASONS = [
  ShortfallReason.RAIN,
  ShortfallReason.BREAKDOWN,
  ShortfallReason.MAINTENANCE,
  ShortfallReason.DRIVER_ABSENT,
  ShortfallReason.GRANTED_DAY,
] as const;

/**
 * On the last two working days, only these motorcycles have their gaps filled:
 * the completeness warning needs something to say.
 */
const RECORDED_TO_THE_END = 2;

export interface TakingFigures {
  readonly amount: number;
  readonly type: RevenueType;
  readonly reason: ShortfallReason | null;
}

/**
 * A share of a usual day as the entry the manager would have typed.
 *
 * The amount is the share of the target, rounded to a hundred. A full day needs
 * no reason; anything less does, and takes the next one in turn — `shortfalls`
 * is how many short days came before this one.
 */
export function takingFor(share: number, dailyTarget: number, shortfalls: number): TakingFigures {
  const amount = Math.round((dailyTarget * share) / 100 / 100) * 100;
  if (amount >= dailyTarget) return { amount, type: RevenueType.FULL_DAY, reason: null };
  const reason = SHORTFALL_REASONS[shortfalls % SHORTFALL_REASONS.length]!;
  if (amount === 0) return { amount, type: RevenueType.NONE, reason };
  return { amount, type: share <= 50 ? RevenueType.HALF_DAY : RevenueType.PARTIAL, reason };
}

interface PlannedTaking extends TakingFigures {
  readonly day: BusinessDay;
  readonly motorcycle: number;
  /** False for a full day put where the history has no record. */
  readonly fromHistory: boolean;
}

/** A source record the replay leaves out, and which rule left it out. */
interface DroppedTaking extends HistoryTaking {
  readonly why: "BEFORE_SERVICE" | "NON_WORKING_DAY" | "STOOD_DOWN";
}

/** A motorcycle declared off the road from a day, and still off it. */
interface PlannedStandDown {
  readonly motorcycle: number;
  readonly from: BusinessDay;
}

export interface TakingsPlan {
  readonly takings: readonly PlannedTaking[];
  readonly dropped: readonly DroppedTaking[];
  /** Motorcycle-days on the last two working days left for the warning. */
  readonly leftUnrecorded: number;
}

/**
 * Every day's takings from day zero to today, oldest first.
 *
 * The history is sparse on purpose, as a manager's own notes would be: it
 * covers well under half of the working days, and a day it does not mention is
 * a day nobody wrote down, not a day without takings. So every working day a
 * motorcycle was in service gets
 * its record — the history's when it has one, a full day when it does not —
 * through today, since the fleet did not stop riding where the history ends.
 *
 * Three kinds of source record are dropped, and counted: one dated before its
 * motorcycle entered service, which the services would refuse, one on a day
 * nobody owes takings, and one on a day its motorcycle was declared off the
 * road (`standDown`), which the day's screen does not ask for. The history
 * carries a few of the first two, so those rules have something to drop.
 */
export function planTakings(
  history: DemoHistory,
  calendar: ReplayCalendar,
  today: BusinessDay,
  terms: ReplayTerms,
  standDown: PlannedStandDown | null = null,
): TakingsPlan {
  const stoodDown = (motorcycle: number, day: BusinessDay) =>
    standDown !== null && standDown.motorcycle === motorcycle && day >= standDown.from;
  const fleet = [...history.fleet].sort((a, b) => a.number - b.number);
  const inServiceFrom = new Map(fleet.map((bike) => [bike.number, bike.inServiceOffset]));

  const dropped: DroppedTaking[] = [];
  const recorded = new Map<string, HistoryTaking>();
  for (const taking of history.takings) {
    if (taking.offset < (inServiceFrom.get(taking.motorcycle) ?? Infinity)) {
      dropped.push({ ...taking, why: "BEFORE_SERVICE" });
    } else if (!isWorkingDay(calendar.dayAt(taking.offset), terms.workingDays)) {
      dropped.push({ ...taking, why: "NON_WORKING_DAY" });
    } else if (stoodDown(taking.motorcycle, calendar.dayAt(taking.offset))) {
      dropped.push({ ...taking, why: "STOOD_DOWN" });
    } else {
      recorded.set(`${taking.offset}:${taking.motorcycle}`, taking);
    }
  }

  const lastTwo = new Set(
    workingDaysBetween(addDays(today, -13), today, terms.workingDays).slice(-2),
  );
  const takings: PlannedTaking[] = [];
  let shortfalls = 0;
  let leftUnrecorded = 0;
  for (let offset = 0; calendar.dayAt(offset) <= today; offset += 1) {
    const day = calendar.dayAt(offset);
    if (!isWorkingDay(day, terms.workingDays)) continue;
    for (const bike of fleet) {
      if (offset < bike.inServiceOffset || stoodDown(bike.number, day)) continue;
      const source = recorded.get(`${offset}:${bike.number}`);
      if (!source && lastTwo.has(day) && bike.number > RECORDED_TO_THE_END) {
        leftUnrecorded += 1;
        continue;
      }
      const figures = takingFor(source?.share ?? 100, terms.dailyTarget, shortfalls);
      if (figures.reason) shortfalls += 1;
      takings.push({ day, motorcycle: bike.number, ...figures, fromHistory: Boolean(source) });
    }
  }
  return { takings, dropped, leftUnrecorded };
}

// ----------------------------------------------- What the history does not hold

/** Placeholder makes and plates, in fleet order. */
const MAKES = [
  { make: "Haojue", model: "HJ125-8", plate: "AA-001-AA" },
  { make: "Sanili", model: "SL150", plate: "AA-002-AA" },
  { make: "Haojue", model: "HJ125-8", plate: "AA-003-AA" },
  { make: "TVS", model: "HLX 125", plate: "AA-004-AA" },
  { make: "Sanili", model: "SL125", plate: "AA-005-AA" },
  { make: "Bajaj", model: "Boxer 100", plate: "AA-006-AA" },
] as const;

/**
 * The one motorcycle off the road: at the garage since three days before the
 * end, and still there, so the day's screen shows it apart and asks nothing of
 * it. No takings are planned for it from then.
 */
const STAND_DOWN = { motorcycle: 5, reason: "REPAIR", daysBeforeEnd: 3 } as const;

/**
 * Placeholder identities: scientists, by convention. The first four ride
 * motorcycles 1 to 4 from the day each entered service, and joined that day;
 * the other two are dated from the end of the history.
 */
const RIDERS = ["Alhazen", "Bhaskara", "Chandrasekhar", "Dirac"] as const;
/** Emmy rides nothing and is suspended since twenty days before the end. */
const SUSPENDED_DRIVER = { name: "Emmy", joinedBeforeEnd: 130, suspendedBeforeEnd: 20 } as const;
const DRIVER_WHO_LEFT = { name: "Fermi", joinedBeforeEnd: 100, leftBeforeEnd: 20 } as const;

/** Demo data, not interface copy: what a manager would have typed. */
const EXPENSE_LABELS: Readonly<Record<HistoryCategory | "ACQUISITION", string>> = {
  ACQUISITION: "Achat de la moto",
  REPAIR: "Réparation au garage",
  PARTS: "Pièces de rechange",
  MAINTENANCE: "Vidange et entretien",
  ADMINISTRATIVE: "Papiers et vignette",
  INSURANCE: "Assurance",
  FUEL: "Plein carburant",
  EQUIPMENT: "Casques et équipement",
  LABOUR: "Main-d'œuvre garage",
  EXCEPTIONAL: "Dépense exceptionnelle",
  OTHER: "Frais divers",
};

/**
 * Registering a motorcycle posts nothing: its price leaves the cash box only
 * through an `ACQUISITION` expense, which the replay adds for each purchase.
 * With those the history alone overdraws both accounts in its first weeks,
 * and nothing in the services would object. Two records close the gap:
 *
 *   — the launch costs of the first motorcycle (papers, equipment, insurance)
 *     run ahead of the capital received by then, so the first partner sends a
 *     float the day after the purchase;
 *   — the first service, paid from the maintenance fund, costs a little more
 *     than the fund has collected by then, so a provision is moved into it the
 *     day before.
 *
 * Both are dated and sized for the history committed beside this file. A
 * history edited so that it needs others says so: `plannedBalances` finds the
 * overdraft, and both the test suite and the script refuse the plan.
 */
const LAUNCH_FLOAT = { offset: 2, partner: 0, amount: 150_000, purpose: "Frais de mise en route" };
const FIRST_PROVISION = {
  offset: 22,
  amount: 25_000,
  label: "Provision avant la première révision",
};

// ------------------------------------------------------------------- The plan

/** The whole of the demo books, as they stand on `today`. */
export function planReplay(history: DemoHistory, today: BusinessDay, terms: ReplayTerms) {
  const calendar = replayCalendar(history, today);
  const { dayAt, beforeEnd } = calendar;
  const fleet = [...history.fleet].sort((a, b) => a.number - b.number);

  const motorcycles = fleet.map((bike, index) => ({
    number: bike.number,
    ...MAKES[index % MAKES.length]!,
    status: "ACTIVE" as const,
    acquiredOn: dayAt(bike.acquiredOffset),
    enteredServiceOn: dayAt(bike.inServiceOffset),
    purchasePrice: bike.price,
  }));

  const assignments = motorcycles.slice(0, RIDERS.length).map((bike, index) => ({
    motorcycle: bike.number,
    driver: RIDERS[index]!,
    startsOn: bike.enteredServiceOn,
  }));
  const drivers = [
    ...assignments.map((ride) => ({
      name: ride.driver,
      status: "ACTIVE" as const,
      joinedOn: ride.startsOn,
      leftOn: null,
    })),
    {
      name: SUSPENDED_DRIVER.name,
      status: "ACTIVE" as const,
      joinedOn: beforeEnd(SUSPENDED_DRIVER.joinedBeforeEnd),
      leftOn: null,
    },
    {
      name: DRIVER_WHO_LEFT.name,
      status: "LEFT" as const,
      joinedOn: beforeEnd(DRIVER_WHO_LEFT.joinedBeforeEnd),
      leftOn: beforeEnd(DRIVER_WHO_LEFT.leftBeforeEnd),
    },
  ].map((driver, index) => ({
    ...driver,
    phone: `+00 00 000 00 ${String(index + 10).padStart(2, "0")}`,
    hasLicence: index % 3 !== 0,
  }));

  const purchases = fleet.map((bike) => ({
    day: dayAt(bike.acquiredOffset),
    category: ExpenseCategory.ACQUISITION,
    account: Account.CASH,
    motorcycle: bike.number,
    amount: bike.price,
    description: `${EXPENSE_LABELS.ACQUISITION} ${bike.number}`,
  }));
  const costs = history.expenses.map((expense) => ({
    day: dayAt(expense.offset),
    category: expense.category,
    account:
      expense.category === "REPAIR" || expense.category === "MAINTENANCE"
        ? Account.MAINTENANCE_FUND
        : Account.CASH,
    motorcycle: expense.motorcycle,
    amount: expense.amount,
    description: EXPENSE_LABELS[expense.category],
  }));

  const contributions = [
    ...history.contributions.map((contribution) => ({ ...contribution, purpose: null })),
    LAUNCH_FLOAT,
  ]
    .map(({ offset, partner, amount, purpose }) => ({
      day: dayAt(offset),
      partner,
      amount,
      purpose,
    }))
    .sort(byDay);

  const standDown = {
    motorcycle: STAND_DOWN.motorcycle,
    reason: STAND_DOWN.reason,
    from: beforeEnd(STAND_DOWN.daysBeforeEnd),
  };

  return {
    calendar,
    ...planTakings(history, calendar, today, terms, standDown),
    motorcycles,
    drivers,
    assignments,
    standDowns: [standDown],
    suspensions: [
      { driver: SUSPENDED_DRIVER.name, from: beforeEnd(SUSPENDED_DRIVER.suspendedBeforeEnd) },
    ],
    expenses: [...purchases, ...costs].sort(byDay),
    contributions,
    debts: [
      {
        type: "SUPPLIER" as const,
        counterparty: "Pièces Torricelli",
        driver: null,
        initialAmount: 60_000,
        contractedOn: beforeEnd(80),
        dueOn: beforeEnd(50),
        repayments: [{ day: beforeEnd(55), amount: 60_000 }],
      },
      {
        type: "SUPPLIER" as const,
        counterparty: "Garage Curie",
        driver: null,
        initialAmount: 350_000,
        contractedOn: beforeEnd(60),
        dueOn: beforeEnd(5),
        repayments: [{ day: beforeEnd(30), amount: 150_000 }],
      },
      {
        type: "DRIVER_LOAN" as const,
        counterparty: null,
        driver: RIDERS[1],
        initialAmount: 80_000,
        contractedOn: beforeEnd(25),
        dueOn: beforeEnd(-12),
        repayments: [{ day: beforeEnd(10), amount: 30_000 }],
      },
      {
        type: "CASH_LOAN" as const,
        counterparty: "Ampère",
        driver: null,
        initialAmount: 200_000,
        contractedOn: beforeEnd(90),
        dueOn: beforeEnd(20),
        repayments: [{ day: beforeEnd(40), amount: 50_000 }],
      },
    ],
    transfers: [
      {
        day: dayAt(FIRST_PROVISION.offset),
        amount: FIRST_PROVISION.amount,
        label: FIRST_PROVISION.label,
      },
      { day: beforeEnd(14), amount: 100_000, label: "Provision entretien trimestriel" },
    ],
    adjustments: [
      { day: beforeEnd(7), amount: 2_500, reason: "Écart de caisse constaté au comptage" },
    ],
  };
}

/** The plan's shape is the one written out above, once. */
export type ReplayPlan = ReturnType<typeof planReplay>;

/** Oldest first; a stable sort keeps the file's order within a day. */
function byDay(a: { readonly day: BusinessDay }, b: { readonly day: BusinessDay }): number {
  return a.day < b.day ? -1 : a.day > b.day ? 1 : 0;
}

// ----------------------------------------------------------- The two accounts

export interface PlannedBalances {
  readonly cash: number;
  readonly maintenanceFund: number;
}

export interface Overdraft extends PlannedBalances {
  readonly day: BusinessDay;
}

/**
 * Where the plan leaves the two accounts, and the first day either of them
 * would end below zero.
 *
 * The services post whatever they are given: an expense against an empty cash
 * box is recorded and the balance goes negative. Books that do that are not a
 * demonstration of anything, so the plan is added up here first — as the lines
 * the domain drafts for each record, the ones the services will post, so this
 * sum cannot drift from the ledger's rules — and the script refuses to write a
 * plan with an overdraft in it.
 */
export function plannedBalances(
  plan: ReplayPlan,
  terms: ReplayTerms,
): { readonly closing: PlannedBalances; readonly firstOverdraft: Overdraft | null } {
  // The drafters want a record to link a line to; the plan has none yet.
  const id = "planned";
  const lines: Pick<DraftLedgerEntry, "account" | "amount" | "date">[] = [
    ...plan.takings.flatMap((taking) =>
      draftRevenueEntries({ id, date: taking.day, ...prepareRevenue(taking, terms) }),
    ),
    ...plan.expenses.map((expense) => draftExpenseEntry({ id, date: expense.day, ...expense })),
    ...plan.contributions.map((contribution) =>
      draftContributionEntry({ id, date: contribution.day, amount: contribution.amount }),
    ),
    ...plan.debts.flatMap((debt) => {
      const opening = loanCashFlow(debt.type);
      return [
        // An advance leaves the cash box when it is made; a cash loan arrives;
        // a supplier's balance moves nothing until it is paid.
        ...(opening
          ? [
              draftLoanEntry({
                debtId: id,
                date: debt.contractedOn,
                amount: debt.initialAmount,
                account: Account.CASH,
                cashFlow: opening,
              }),
            ]
          : []),
        ...debt.repayments.map((repayment) =>
          draftRepaymentEntry({
            id,
            date: repayment.day,
            amount: repayment.amount,
            account: Account.CASH,
            cashFlow: debt.type === "DRIVER_LOAN" ? "in" : "out",
          }),
        ),
      ];
    }),
    ...plan.transfers.flatMap((transfer) =>
      draftTransferEntries({
        date: transfer.day,
        amount: transfer.amount,
        from: Account.CASH,
        to: Account.MAINTENANCE_FUND,
        note: transfer.label,
        groupId: id,
      }),
    ),
    // The domain drafts no adjustment: the ledger writes its one line itself,
    // out of the cash box by the amount counted short.
    ...plan.adjustments.map((adjustment) => ({
      account: Account.CASH,
      amount: -adjustment.amount,
      date: adjustment.day,
    })),
  ].sort((a, b) => byDay({ day: a.date }, { day: b.date }));

  const closing = { cash: 0, maintenanceFund: 0 };
  let firstOverdraft: Overdraft | null = null;
  lines.forEach((line, index) => {
    if (line.account === Account.CASH) closing.cash += line.amount;
    else closing.maintenanceFund += line.amount;
    const endsTheDay = lines[index + 1]?.date !== line.date;
    if (endsTheDay && !firstOverdraft && (closing.cash < 0 || closing.maintenanceFund < 0)) {
      firstOverdraft = { day: line.date, ...closing };
    }
  });
  return { closing, firstOverdraft };
}
