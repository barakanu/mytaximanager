import { prisma, type Prisma } from "@mtm/database";
import { dateToBusinessDay, toMajorString } from "@mtm/domain";
import { afterRecorded, csvDataset, dateRange, dayOf } from "../writer";

/** The partners' contributions, with a foreign transfer's own figures beside them. */
const CONTRIBUTION_SELECT = {
  id: true,
  date: true,
  amount: true,
  reference: true,
  purpose: true,
  voidedAt: true,
  voidReason: true,
  createdAt: true,
  partner: { select: { name: true } },
  transfer: {
    select: { currencyCode: true, amount: true, fees: true, minorUnitExponent: true },
  },
} satisfies Prisma.ContributionSelect;

type ContributionRow = Prisma.ContributionGetPayload<{ select: typeof CONTRIBUTION_SELECT }>;

export const contributions = csvDataset<ContributionRow>({
  columns: [
    "date",
    "partner",
    "amount_minor_units",
    "amount",
    "currency",
    "reference",
    "purpose",
    "foreign_currency",
    "foreign_amount_minor_units",
    "foreign_fees_minor_units",
    "foreign_minor_unit_exponent",
    "voided_on",
    "void_reason",
    "recorded_at",
    "contribution_id",
  ],
  page: (range, last, take) =>
    prisma.contribution.findMany({
      where: { date: dateRange(range), ...(last ? afterRecorded("date", last) : {}) },
      select: CONTRIBUTION_SELECT,
      orderBy: [{ date: "asc" }, { createdAt: "asc" }, { id: "asc" }],
      take,
    }),
  row: (contribution, { terms }) => [
    dateToBusinessDay(contribution.date),
    contribution.partner.name,
    contribution.amount,
    toMajorString(contribution.amount, terms.currency),
    terms.currency.code,
    contribution.reference,
    contribution.purpose,
    contribution.transfer?.currencyCode ?? "",
    contribution.transfer?.amount ?? "",
    contribution.transfer?.fees ?? "",
    contribution.transfer?.minorUnitExponent ?? "",
    dayOf(contribution.voidedAt, terms),
    contribution.voidReason,
    contribution.createdAt.toISOString(),
    contribution.id,
  ],
});
