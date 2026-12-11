/**
 * Operating terms as they are stored: one row of columns, a peg as an integer
 * rather than a float. The working week is not here: it is dated, in its own
 * table, and the screens own it (`expectation.ts`).
 *
 * The row is the source at runtime. Time zone,
 * currency, peg and the two defaults a new motorcycle inherits are read from
 * it and edited from Settings, each change on the trail; `OPERATION` only
 * seeds a database that has no row yet. The currency is the one guarded
 * column: every stored amount is a bare integer in it, so it may change only
 * while no amount is recorded anywhere (the services refuse, and a trigger
 * refuses a hand edit).
 */

import { scaledPeg } from "./money/peg";
import { assertValidOperatingTerms, type OperatingTerms } from "./operating-terms";

/** The `operations` row's columns, as the services read them and the migrate step writes them. */
export interface StoredOperatingTerms {
  readonly timeZone: string;
  readonly currencyCode: string;
  readonly minorUnitExponent: number;
  readonly defaultDailyTarget: number;
  readonly defaultMaintenanceShare: number;
  readonly foreignCurrencyCode: string | null;
  readonly foreignMinorUnitExponent: number | null;
  readonly pegScaled: bigint | null;
}

export function toStoredOperatingTerms(terms: OperatingTerms): StoredOperatingTerms {
  return {
    timeZone: terms.timeZone,
    currencyCode: terms.currency.code,
    minorUnitExponent: terms.currency.minorUnitExponent,
    defaultDailyTarget: terms.defaultDailyTarget,
    defaultMaintenanceShare: terms.defaultMaintenanceShare,
    foreignCurrencyCode: terms.fixedRate?.foreignCode ?? null,
    foreignMinorUnitExponent: terms.fixedRate?.foreignMinorUnitExponent ?? null,
    pegScaled: terms.fixedRate ? scaledPeg(terms.fixedRate) : null,
  };
}

/**
 * Runtime terms for arithmetic and screens, from the stored row. A peg is
 * read only when its three columns are all set (a CHECK holds them together).
 * Refuses a row no fleet could run on, as a misconfigured deployment would be
 * refused at boot.
 */
export function termsFromStorage(row: StoredOperatingTerms): OperatingTerms {
  const pegged =
    row.foreignCurrencyCode !== null &&
    row.foreignMinorUnitExponent !== null &&
    row.pegScaled !== null;
  const terms: OperatingTerms = {
    timeZone: row.timeZone,
    currency: { code: row.currencyCode, minorUnitExponent: row.minorUnitExponent },
    defaultDailyTarget: row.defaultDailyTarget,
    defaultMaintenanceShare: row.defaultMaintenanceShare,
    ...(pegged
      ? {
          fixedRate: {
            foreignCode: row.foreignCurrencyCode!,
            foreignMinorUnitExponent: row.foreignMinorUnitExponent!,
            scaledRate: Number(row.pegScaled),
          },
        }
      : {}),
  };
  assertValidOperatingTerms(terms);
  return terms;
}
