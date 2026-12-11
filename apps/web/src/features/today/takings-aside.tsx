import { useTranslations } from "next-intl";

/**
 * Where a recorded day's takings went, in one line.
 *
 * The figure beside it is the whole day. A full day says what it set aside
 * for maintenance; a short day says the whole of it stayed in the cash box.
 * A day with nothing in says neither.
 */
export function TakingsAside({
  amount,
  maintenanceShare,
  money,
}: {
  amount: number;
  maintenanceShare: number;
  /** An amount as text, as the screen prints it. */
  money: (minorUnits: number) => string;
}) {
  const t = useTranslations();
  if (amount <= 0) return null;
  if (maintenanceShare > 0) {
    return (
      <span className="text-ink-muted" data-testid="takings-set-aside">
        {t("today.setAside", { amount: money(maintenanceShare) })}
      </span>
    );
  }
  return (
    <span className="text-ink-muted" data-testid="takings-stayed-in-cash">
      {t("today.stayedInCash")}
    </span>
  );
}
