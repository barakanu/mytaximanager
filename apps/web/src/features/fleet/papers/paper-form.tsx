"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { addDriverPaper, addPaper, correctDriverPaper, correctPaper } from "@/app/actions/fleet";
import { RecordForm } from "@/components/domain/record-form";
import { ChangeReasonField } from "@/components/domain/change-reason-field";
import { DateField } from "@/components/ui/date-field";
import { FormGrid, Input, LabelledField, Textarea } from "@/components/ui/field";
import { fieldMessage } from "@/lib/messages";
import {
  DRIVER_PAPER_KINDS,
  PAPER_KINDS,
  businessDayOrNull,
  type BusinessDay,
  type DriverPaperKind,
  type PaperKind,
} from "@mtm/domain";
import { EnumSelect } from "@/components/domain/selects";
import { TextLink } from "@/components/ui/text-link";
import { hrefWith } from "@/lib/routes";

/**
 * Recording a paper, or correcting one.
 *
 * The same fields either way; a correction carries the paper's id and asks
 * why. The label is asked for only when the kind names nothing — an insurance
 * needs no title — and the issue date is capped at today while the expiry is
 * a plan: a term lies ahead, and the whole point of typing it in is to be
 * warned before it arrives. The expiry cannot precede the issue, so the issue
 * date is held in state and handed to the expiry as its floor.
 *
 * A new paper may start from what an expense already said — its kind and the
 * day it was paid for (`initial`) — so a renewal paid at the insurer's is one
 * expiry date away from recorded.
 */
export function PaperForm({
  today,
  paper,
  initial,
  ...holder
}: {
  today: BusinessDay;
  /** The paper being corrected; absent for a new one. */
  paper?: EditablePaper;
  /** What a new paper starts from, when a link said it. */
  initial?: { readonly kind: string; readonly issuedOn: BusinessDay | null } | undefined;
} & ({ motorcycleId: string } | { driverId: string })) {
  const t = useTranslations();
  const locale = useLocale();
  const forDriver = "driverId" in holder;
  const [kind, setKind] = useState<string>(
    paper?.kind ?? initial?.kind ?? (forDriver ? "LICENCE" : "INSURANCE"),
  );
  const [issuedOn, setIssuedOn] = useState<string>(paper?.issuedOn ?? initial?.issuedOn ?? "");
  const editing = paper !== undefined;

  return (
    <RecordForm
      action={
        editing
          ? forDriver
            ? correctDriverPaper
            : correctPaper
          : forDriver
            ? addDriverPaper
            : addPaper
      }
      submitLabel={editing ? t("common.save") : t("common.add")}
      {...(editing ? {} : { submitIcon: "plus" as const })}
      resetOnSuccess={!editing}
      successLabel={t("paper.saved")}
      testId={editing ? `edit-paper-${paper.id}` : "add-paper"}
    >
      {(errors, params) => (
        <FormGrid>
          {"motorcycleId" in holder ? (
            <input type="hidden" name="motorcycleId" value={holder.motorcycleId} />
          ) : (
            <input type="hidden" name="driverId" value={holder.driverId} />
          )}
          {editing ? <input type="hidden" name="id" value={paper.id} /> : null}

          <LabelledField
            label={t("paper.type")}
            error={fieldMessage(t, errors, "kind")}
            render={(control) =>
              forDriver ? (
                <EnumSelect
                  {...control}
                  namespace="driverPaperKind"
                  values={DRIVER_PAPER_KINDS}
                  name="kind"
                  value={kind}
                  onChange={(event) => setKind(event.target.value)}
                  data-testid="paper-kind"
                />
              ) : (
                <EnumSelect
                  {...control}
                  namespace="paperKind"
                  values={PAPER_KINDS}
                  name="kind"
                  value={kind}
                  onChange={(event) => setKind(event.target.value)}
                  data-testid="paper-kind"
                />
              )
            }
          />
          {kind === "OTHER" ? (
            <LabelledField
              label={t("field.label")}
              error={fieldMessage(t, errors, "label")}
              render={(control) => (
                <Input
                  {...control}
                  name="label"
                  defaultValue={paper?.label ?? ""}
                  required
                  maxLength={200}
                  data-testid="paper-label"
                />
              )}
            />
          ) : null}
          <LabelledField
            label={t("common.optional", { label: t("field.issuedOn") })}
            error={fieldMessage(t, errors, "issuedOn", params, locale)}
            render={(control) => (
              <DateField
                {...control}
                today={today}
                beforeActivity
                name="issuedOn"
                value={issuedOn}
                onChange={(event) => setIssuedOn(event.target.value)}
              />
            )}
          />
          <LabelledField
            label={t("common.optional", { label: t("field.expiresOn") })}
            error={fieldMessage(t, errors, "expiresOn", params, locale)}
            render={(control) => (
              <DateField
                {...control}
                today={today}
                plan
                min={businessDayOrNull(issuedOn) ?? ""}
                name="expiresOn"
                defaultValue={paper?.expiresOn ?? ""}
                data-testid="paper-expires"
              />
            )}
          />
          <LabelledField
            label={t("common.optional", { label: t("field.reference") })}
            error={fieldMessage(t, errors, "reference")}
            render={(control) => (
              <Input
                {...control}
                name="reference"
                defaultValue={paper?.reference ?? ""}
                maxLength={200}
                autoComplete="off"
                data-testid="paper-reference"
              />
            )}
          />
          <LabelledField
            className="sm:col-span-2"
            label={t("common.optional", { label: t("field.notes") })}
            error={fieldMessage(t, errors, "notes")}
            render={(control) => (
              <Textarea
                {...control}
                name="notes"
                defaultValue={paper?.notes ?? ""}
                maxLength={2000}
                className="min-h-20"
              />
            )}
          />
          {editing ? <ChangeReasonField error={errors.reason} /> : null}
          {"motorcycleId" in holder && kind === "INSURANCE" ? (
            <p className="sm:col-span-2">
              <TextLink
                href={hrefWith("/expenses/new", {
                  motorcycle: holder.motorcycleId,
                  category: "INSURANCE",
                  ...(issuedOn ? { day: issuedOn } : {}),
                })}
                standalone
                data-testid="insurance-record-payment"
              >
                {t("paper.recordPayment")}
              </TextLink>
            </p>
          ) : null}
        </FormGrid>
      )}
    </RecordForm>
  );
}

export interface EditablePaper {
  readonly id: string;
  readonly kind: PaperKind | DriverPaperKind;
  readonly label: string | null;
  readonly issuedOn: BusinessDay | null;
  readonly expiresOn: BusinessDay | null;
  readonly reference: string | null;
  readonly notes: string | null;
}
