import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { currentBusinessDay } from "@mtm/services";
import { requireManagerPage } from "@/lib/session";
import { FormPage } from "@/components/layout/form-page";
import { OnThisDevice } from "@/features/offline/on-this-device";
import { TransferForm } from "@/features/ledger/forms/transfer-form";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("cashbook");
  return { title: t("newTransfer") };
}

/**
 * Moving cash between the two accounts, on a page of its own.
 *
 * The form used to sit folded at the foot of the cash book, under the journal
 * it adds two legs to. Here it has a title, a way back and an address a
 * manager can be sent to, and the journal is a list again. The transfer goes
 * through the on-device queue; what is still on the device is listed above
 * the form, so a transfer that has not arrived yet is not typed twice.
 *
 * The manager's alone: a partner who opens the address is shown the cash book
 * instead, as the new-expense page answers a reader who is not the manager.
 */
export default async function NewTransferPage() {
  const user = await requireManagerPage("/cashbook");
  const [t, today] = await Promise.all([getTranslations(), currentBusinessDay()]);

  return (
    <FormPage
      title={t("cashbook.newTransfer")}
      description={t("cashbook.transfer")}
      back={{ href: "/cashbook", screen: t("nav.cashbook") }}
      aside={<OnThisDevice ownerId={user.id} kinds={["transfer"]} />}
    >
      <TransferForm today={today} />
    </FormPage>
  );
}
