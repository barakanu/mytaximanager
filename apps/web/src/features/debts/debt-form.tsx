"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import {
  Account,
  DebtType,
  businessDayOrNull,
  isDriverAdvance,
  isMemberOf,
  loanCashFlow,
  membersOf,
  type BusinessDay,
} from "@mtm/domain";
import { AmountInput } from "@/components/domain/amount-input";
import { QueuedFormNotice } from "@/features/offline/queued-form-notice";
import { AccountSelect, DriverSelect, EnumSelect } from "@/components/domain/selects";
import { LiveFields } from "@/components/ui/live-fields";
import { DateField } from "@/components/ui/date-field";
import { FormActions } from "@/components/ui/form-actions";
import { FormGrid, Input, LabelledField } from "@/components/ui/field";
import { Button, ButtonLink } from "@/components/ui/button";
import { useQueuedSubmit } from "@/lib/offline/use-queued-submit";
import { prepareDebt } from "@/features/ledger/payloads/entries";
import { fieldMessage } from "@/lib/messages";

/**
 * Opening a debt.
 *
 * Both kinds that move cash go through the on-device queue. A driver advance
 * leaves the box the moment it is granted — often outdoors — a cash loan
 * arrives the same way, and a supplier balance, though it moves no cash on
 * the day, doubles a liability if a lost answer makes somebody submit it
 * twice. The mutation id is minted here and only replaced once the server
 * has the entry, so a retry is always the same debt.
 *
 * A saved entry empties the form for the next one and offers the list, where
 * what was just typed is shown — or, with no network, listed as still on the
 * device above it — the same trace the expense form leaves.
 *
 * Opened from a driver's page ("Nouvelle avance"), it starts as an advance to
 * that driver: `driverId` names them, and one the select does not offer is
 * ignored.
 */
export function DebtForm({
  today,
  drivers,
  driverId: initialDriverId,
}: {
  today: BusinessDay;
  drivers: readonly { id: string; name: string }[];
  /** The driver an advance is opened for, when the page was opened for one. */
  driverId?: string | undefined;
}) {
  const t = useTranslations();
  // One field-error map: what the builder refused, or what the server did.
  const { busy, notice, send, clearNotice, fieldErrors, formRef, alertRef } = useQueuedSubmit();
  const [type, setType] = useState<string>(
    initialDriverId ? DebtType.DRIVER_LOAN : DebtType.SUPPLIER,
  );
  const chosenType = isMemberOf(DebtType, type) ? type : DebtType.SUPPLIER;
  const isAdvance = isDriverAdvance(chosenType);
  const movesCash = loanCashFlow(chosenType) !== null;

  const [counterparty, setCounterparty] = useState("");
  const [amount, setAmount] = useState("");
  const [contractedOn, setContractedOn] = useState<string>(today);
  const [dueOn, setDueOn] = useState("");
  const [description, setDescription] = useState("");
  const [driverId, setDriverId] = useState(initialDriverId ?? "");
  const [account, setAccount] = useState<Account>(Account.CASH);
  // Something was kept, on the server or on the device: the list is where to
  // see it, and the offer stays until the next entry is started.
  const [saved, setSaved] = useState(false);

  const save = async () => {
    clearNotice();
    // `required` lets spaces through; the builder refuses a blank supplier,
    // and the submit is never greyed out on it.
    const kept = await send(
      prepareDebt({
        type: chosenType,
        counterparty,
        amountText: amount,
        contractedOn,
        dueOn,
        description,
        driverId,
        account,
      }),
    );
    if (!kept) return;

    setSaved(true);
    setCounterparty("");
    setAmount("");
    setDueOn("");
    setDescription("");
    setDriverId("");
    setAccount(Account.CASH);
  };

  return (
    <form
      ref={formRef}
      data-testid="add-debt"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <LiveFields className="flex flex-col gap-5">
        <FormGrid>
          <LabelledField
            label={t("field.type")}
            render={(control) => (
              <EnumSelect
                {...control}
                namespace="debtType"
                values={membersOf(DebtType).filter((type) => type !== DebtType.DRIVER_ARREARS)}
                name="type"
                value={type}
                onChange={(event) => setType(event.target.value)}
              />
            )}
          />
          {/* Shown for a supplier balance only, so it is named for what it is: an
            advance names its driver below, and "counterparty" was a word for
            both that fitted neither. */}
          {isAdvance ? null : (
            <LabelledField
              label={chosenType === DebtType.CASH_LOAN ? t("field.lender") : t("field.supplier")}
              error={fieldMessage(t, fieldErrors, "counterparty")}
              render={(control) => (
                <Input
                  {...control}
                  name="counterparty"
                  value={counterparty}
                  maxLength={200}
                  required
                  onChange={(event) => setCounterparty(event.target.value)}
                />
              )}
            />
          )}
          <LabelledField
            label={t("field.initialAmount")}
            error={fieldMessage(t, fieldErrors, "initialAmount")}
            render={(control) => (
              <AmountInput
                {...control}
                name="initialAmount"
                value={amount}
                min={0}
                required
                onChange={(event) => {
                  setSaved(false);
                  setAmount(event.target.value);
                }}
              />
            )}
          />
          <LabelledField
            label={t("field.contractedOn")}
            render={(control) => (
              <DateField
                {...control}
                name="contractedOn"
                value={contractedOn}
                today={today}
                required
                onChange={(event) => setContractedOn(event.target.value)}
              />
            )}
          />
          {/* A plan: the one date here allowed to lie ahead. Nothing falls due
            before it was contracted, so the picker starts there — once what
            was typed for that day is a day at all. */}
          <LabelledField
            label={t("common.optional", { label: t("field.dueOn") })}
            hint={t("debt.dueOnHelp")}
            render={(control) => (
              <DateField
                {...control}
                name="dueOn"
                today={today}
                plan
                min={businessDayOrNull(contractedOn) ?? ""}
                value={dueOn}
                onChange={(event) => setDueOn(event.target.value)}
              />
            )}
          />
          <LabelledField
            label={t("common.optional", { label: t("field.description") })}
            className="sm:col-span-2"
            render={(control) => (
              <Input
                {...control}
                name="description"
                value={description}
                maxLength={2000}
                onChange={(event) => setDescription(event.target.value)}
              />
            )}
          />
          {isAdvance ? (
            <LabelledField
              label={t("driver.one")}
              hint={t("debt.driverHelp")}
              error={fieldMessage(t, fieldErrors, "driverId")}
              render={(control) => (
                <DriverSelect
                  {...control}
                  name="driverId"
                  drivers={drivers}
                  empty="none"
                  value={driverId}
                  required
                  onChange={(event) => setDriverId(event.target.value)}
                />
              )}
            />
          ) : chosenType === DebtType.SUPPLIER ? (
            <LabelledField
              label={t("common.optional", { label: t("driver.one") })}
              hint={t("debt.driverHelp")}
              error={fieldMessage(t, fieldErrors, "driverId")}
              render={(control) => (
                <DriverSelect
                  {...control}
                  name="driverId"
                  drivers={drivers}
                  empty="none"
                  value={driverId}
                  onChange={(event) => setDriverId(event.target.value)}
                />
              )}
            />
          ) : null}
          {movesCash ? (
            <LabelledField
              label={isAdvance ? t("debt.paidFrom") : t("debt.collectedInto")}
              render={(control) => (
                <AccountSelect
                  {...control}
                  name="account"
                  value={account}
                  onChange={(event) => {
                    const chosen = event.target.value;
                    if (isMemberOf(Account, chosen)) setAccount(chosen);
                  }}
                />
              )}
            />
          ) : null}
        </FormGrid>

        <QueuedFormNotice notice={notice} alertRef={alertRef} />

        <FormActions>
          <Button type="submit" icon="plus" busy={busy}>
            {t("common.add")}
          </Button>
          {saved ? (
            <ButtonLink href="/debts" variant="ghost" data-testid="view-debts">
              {t("debt.viewList")}
            </ButtonLink>
          ) : null}
        </FormActions>
      </LiveFields>
    </form>
  );
}
