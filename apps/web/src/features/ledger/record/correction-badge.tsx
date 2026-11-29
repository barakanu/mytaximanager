import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";

/**
 * What a row says about a correction, in one place.
 *
 * Three states, told apart by what the record carries: a journal line that
 * reverses another is an "Extourne"; a record that has been voided is
 * "Annulé"; a live record that replaced a voided one is a "Correction". The
 * lists used to badge the first two and not the third, so a partner reading
 * the expenses saw the struck-through original and had to open the page to
 * learn what replaced it. Nothing here offers to edit or delete a line.
 *
 * `null` when the record is an ordinary one, so a row's badge slot stays
 * empty rather than drawing a gap.
 */
export function CorrectionBadge({
  voidedAt,
  correctsId,
  reversesId,
  testId,
}: {
  voidedAt?: Date | string | null;
  correctsId?: string | null;
  reversesId?: string | null;
  testId?: string;
}) {
  const t = useTranslations("correction");
  if (reversesId) {
    return (
      <Badge tone="warning" testId={testId ?? "reversal-badge"}>
        {t("reversalBadge")}
      </Badge>
    );
  }
  if (voidedAt) {
    return (
      <Badge tone="neutral" testId={testId}>
        {t("voided")}
      </Badge>
    );
  }
  if (correctsId) {
    return (
      <Badge tone="info" icon="edit" testId={testId ?? "successor-badge"}>
        {t("successorBadge")}
      </Badge>
    );
  }
  return null;
}
