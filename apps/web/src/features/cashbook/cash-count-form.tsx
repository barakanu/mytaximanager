"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import type { Account, BusinessDay } from "@mtm/domain";
import { AmountInput } from "@/components/domain/amount-input";
import { Money } from "@/components/domain/money";
import { QueuedFormNotice } from "@/features/offline/queued-form-notice";
import { prepareCashCount } from "@/features/ledger/payloads/entries";
import { Button } from "@/components/ui/button";
import { FormActions } from "@/components/ui/form-actions";
import { FormGrid, Input, LabelledField } from "@/components/ui/field";
import { LiveFields } from "@/components/ui/live-fields";
import { readConnectivity } from "@/lib/offline/connectivity";
import { useQueuedSubmit } from "@/lib/offline/use-queued-submit";
import { fieldMessage } from "@/lib/messages";

/**
 * Counting one account, on the day and the account the page already chose.
 *
 * Through the on-device queue, so a count typed without signal still lands
 * exactly once when the network returns. The books are shown, not typed: the
 * server reads them again when the count arrives, and a matching count that
 * lands online refreshes into its own page. A reason is asked for against the
 * figure on screen, and again by the server if the books have moved since.
 */
export function CashCountForm({
  day,
  account,
  bookBalance,
}: {
  day: BusinessDay;
  account: Account;
  /** What the account held through `day`, as the page read it. */
  bookBalance: number;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const router = useRouter();
  const { busy, notice, send, clearNotice, fieldErrors, formRef, alertRef } = useQueuedSubmit({
    successKey: "cashbook.countRecorded",
  });
  const [counted, setCounted] = useState("");
  const [note, setNote] = useState("");

  const save = async () => {
    clearNotice();
    const kept = await send(
      prepareCashCount({
        day,
        account,
        countedText: counted,
        note,
        bookBalance,
      }),
    );
    if (!kept) {
      // A refusal about the gap is judged against books that may have moved
      // under the open form; read them again so the figure beside the reason
      // is the one the refusal meant. Not with no network: the page could not
      // be read, and the browser would trade the form for the offline page.
      if (readConnectivity().connection === "online") router.refresh();
      return;
    }
    if (kept === "queued") {
      setCounted("");
      setNote("");
    }
    // Online and taken: refresh lets the page find the live count and open it.
  };

  return (
    <form
      ref={formRef}
      data-testid="cash-count-form"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <LiveFields className="flex flex-col gap-4">
        <p className="text-ink-muted flex items-baseline gap-2 text-sm">
          <span>{t("cashbook.countBooks")}</span>
          <span data-testid="count-books">
            <Money amount={bookBalance} />
          </span>
        </p>
        <FormGrid>
          <LabelledField
            label={t("cashbook.countCounted")}
            error={fieldMessage(t, fieldErrors, "counted", undefined, locale)}
            render={(control) => (
              <AmountInput
                {...control}
                name="counted"
                data-testid="count-counted"
                value={counted}
                required
                autoFocus
                onChange={(event) => setCounted(event.target.value)}
              />
            )}
          />
          <LabelledField
            label={t("cashbook.countReason")}
            hint={t("cashbook.countReasonHelp")}
            error={fieldMessage(t, fieldErrors, "note", undefined, locale)}
            render={(control) => (
              <Input
                {...control}
                name="note"
                data-testid="count-note"
                value={note}
                maxLength={200}
                onChange={(event) => setNote(event.target.value)}
              />
            )}
          />
        </FormGrid>

        <QueuedFormNotice notice={notice} alertRef={alertRef} />

        <FormActions>
          <Button type="submit" busy={busy}>
            {t("cashbook.count")}
          </Button>
        </FormActions>
      </LiveFields>
    </form>
  );
}
