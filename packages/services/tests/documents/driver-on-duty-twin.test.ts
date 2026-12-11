import { beforeAll, describe, expect, it } from "vitest";
import {
  type BusinessDay,
  addDays,
  businessDayToDate,
  driverOnDutyOn,
  toBusinessDay,
} from "@mtm/domain";
import { driverOnDuty } from "../../src/documents/revenues";
import { fleetCalendar } from "../../src/fleet/calendar";
import {
  createDriver,
  createManager,
  createMotorcycle,
  db,
  resetDatabase,
} from "../support/helpers";

/**
 * "Who was on duty on a motorcycle that day" is written twice: once in the
 * domain (`driverOnDutyOn`), over the calendar a screen loads for the day's
 * expectation, and once as a query (`driverOnDuty`), which a revenue asks
 * inside its own transaction to attribute the takings. A revenue attributed to
 * a rider the day's screen called absent, or to nobody on a day the screen
 * said was theirs, is the disagreement this proves cannot happen.
 *
 * Over two motorcycles whose rides start, end, leave a gap and hand over, and
 * suspensions that begin before a ride, end the day before another begins,
 * touch end to end, stay open, or were voided; on every day from before the
 * first period to after the last, where a boundary would slip.
 */

const FROM = toBusinessDay("2026-01-01");
const TO = toBusinessDay("2026-01-31");

const day = (text: string) => businessDayToDate(toBusinessDay(text));

let motorcycles: string[] = [];

beforeAll(async () => {
  await resetDatabase();
  const manager = await createManager();
  const first = await createMotorcycle({ number: 1, enteredServiceOn: "2026-01-02" });
  const second = await createMotorcycle({ number: 2, enteredServiceOn: "2026-01-02" });
  motorcycles = [first.id, second.id];
  const [ada, grace, emmy] = [
    await createDriver("Ada"),
    await createDriver("Grace"),
    await createDriver("Emmy"),
  ];

  await db.assignment.createMany({
    data: [
      // The first motorcycle: Ada, a two-day gap, then Grace for good.
      {
        motorcycleId: first.id,
        driverId: ada!.id,
        startsOn: day("2026-01-03"),
        endsOn: day("2026-01-10"),
      },
      { motorcycleId: first.id, driverId: grace!.id, startsOn: day("2026-01-13") },
      // The second: Emmy, handed over the next day to Ada.
      {
        motorcycleId: second.id,
        driverId: emmy!.id,
        startsOn: day("2026-01-02"),
        endsOn: day("2026-01-15"),
      },
      {
        motorcycleId: second.id,
        driverId: ada!.id,
        startsOn: day("2026-01-16"),
        endsOn: day("2026-01-28"),
      },
    ],
  });

  const voided = { voidedAt: new Date(), voidedById: manager.id, voidReason: "entered in error" };
  await db.driverSuspension.createMany({
    data: [
      // Begun before Ada's first ride, ended inside it.
      { driverId: ada!.id, startsOn: day("2026-01-01"), endsOn: day("2026-01-04") },
      // Two, end to end, then an open one after a day's gap.
      { driverId: grace!.id, startsOn: day("2026-01-15"), endsOn: day("2026-01-16") },
      { driverId: grace!.id, startsOn: day("2026-01-17"), endsOn: day("2026-01-17") },
      { driverId: grace!.id, startsOn: day("2026-01-19") },
      // Ending the day before her handover: she is back for one day.
      { driverId: emmy!.id, startsOn: day("2026-01-10"), endsOn: day("2026-01-14") },
      // Voided: it never happened, and overlaps nothing live.
      { driverId: ada!.id, startsOn: day("2026-01-20"), endsOn: day("2026-01-22"), ...voided },
      { driverId: emmy!.id, startsOn: day("2026-01-03"), endsOn: day("2026-01-05"), ...voided },
    ],
  });
});

function everyDay(): BusinessDay[] {
  const days: BusinessDay[] = [];
  for (let current = FROM; current <= TO; current = addDays(current, 1)) days.push(current);
  return days;
}

describe("the driver on duty", () => {
  it("is the same answered by the query and by the domain, day by day", async () => {
    const calendar = await fleetCalendar(FROM, TO);
    let onDuty = 0;
    let nobody = 0;
    for (const motorcycleId of motorcycles) {
      for (const current of everyDay()) {
        const inDomain = driverOnDutyOn(calendar, motorcycleId, current);
        const inQuery = await db.$transaction((tx) => driverOnDuty(tx, motorcycleId, current));
        expect(inQuery, `motorcycle ${motorcycleId} on ${current}`).toBe(inDomain);
        if (inDomain) onDuty += 1;
        else nobody += 1;
      }
    }
    // Both answers occur, or agreeing would prove nothing.
    expect(onDuty).toBeGreaterThan(10);
    expect(nobody).toBeGreaterThan(10);
  });
});
