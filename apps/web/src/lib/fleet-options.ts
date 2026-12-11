import "server-only";

import type { BusinessDay } from "@mtm/domain";
import { ridersOn, selectableDrivers, selectableMotorcycles } from "@mtm/services";

export interface MotorcycleOption {
  readonly id: string;
  readonly number: number;
  /** Who rides it today; `null` when nobody does, `""` when anonymised. */
  readonly rider: string | null;
  readonly riderId: string | null;
}

export interface DriverOption {
  readonly id: string;
  readonly name: string;
  /** The motorcycle this driver rides today, if any. */
  readonly motorcycleNumber: number | null;
}

/**
 * The choices a correction form offers, with the one its record already names
 * kept whether or not it is still offered.
 *
 * A motorcycle since sold, a driver since gone, is no longer offered; a select
 * without it would show another choice while the correction kept the
 * original, and a correction of the title alone would quietly change the
 * subject. Five pages wrote this five ways; this is the one.
 */
export function withCurrent<T extends { readonly id: string }>(
  offered: readonly T[],
  current: T | null | undefined,
): readonly T[] {
  if (!current || offered.some((item) => item.id === current.id)) return offered;
  return [current, ...offered];
}

/**
 * What the assignment forms offer, read once for the page that holds them.
 *
 * Each driver is named with the motorcycle they already ride, and each
 * motorcycle with whoever rides it today, so handing a driver a second
 * motorcycle — or a motorcycle a second rider — is a choice made knowingly
 * rather than an overlap the database refuses after the fact.
 */

export async function driverOptionsOn(today: BusinessDay): Promise<DriverOption[]> {
  const [drivers, riders, motorcycles] = await Promise.all([
    selectableDrivers(),
    ridersOn(today),
    selectableMotorcycles(today),
  ]);
  const numberOf = new Map(motorcycles.map((motorcycle) => [motorcycle.id, motorcycle.number]));
  const ridingNow = new Map(
    [...riders.entries()].map(([motorcycleId, rider]) => [
      rider.driverId,
      numberOf.get(motorcycleId) ?? null,
    ]),
  );
  return drivers.map((driver) => ({
    id: driver.id,
    name: driver.name,
    motorcycleNumber: ridingNow.get(driver.id) ?? null,
  }));
}

export async function motorcycleOptionsOn(today: BusinessDay): Promise<MotorcycleOption[]> {
  const [motorcycles, riders] = await Promise.all([selectableMotorcycles(today), ridersOn(today)]);
  return motorcycles.map((motorcycle) => {
    const rider = riders.get(motorcycle.id);
    return {
      id: motorcycle.id,
      number: motorcycle.number,
      rider: rider ? rider.driverName : null,
      riderId: rider ? rider.driverId : null,
    };
  });
}
