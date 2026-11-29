import { getTranslations } from "next-intl/server";
import { Popover } from "@/components/ui/popover";
import { PopoverMenu } from "@/components/ui/popover-menu";

/**
 * The two writes that add to the journal without being a takings or a cost,
 * each on a page of its own, reached from the cash book's header: they used
 * to sit folded at the foot of the page, under the journal they add to, where
 * a manager looking for them scrolled past every movement of the month first.
 */
export async function CorrectionsMenu() {
  const t = await getTranslations("cashbook");
  return (
    <Popover icon="edit" summary={t("correctionsMenu")} testId="cashbook-corrections" align="end">
      <div className="px-3 pt-1 pb-2">
        <p className="text-ink text-sm font-semibold">{t("corrections")}</p>
        <p className="text-ink-faint mt-1 text-xs">{t("correctionsHelp")}</p>
      </div>
      <PopoverMenu
        label={t("corrections")}
        options={[
          {
            key: "count",
            href: "/cashbook/counts/new",
            label: t("newCount"),
            icon: "cashbook",
            testId: "new-count",
          },
          {
            key: "transfer",
            href: "/cashbook/transfers/new",
            label: t("newTransfer"),
            icon: "capital",
            testId: "new-transfer",
          },
          {
            key: "adjustment",
            href: "/cashbook/adjustments/new",
            label: t("newAdjustment"),
            icon: "edit",
            testId: "new-adjustment",
          },
        ]}
      />
    </Popover>
  );
}
