"use client";

import { useTranslations } from "next-intl";
import { completeExpenseDetails } from "@/app/actions/expenses";
import { ChangeReasonField } from "@/components/domain/change-reason-field";
import { RecordForm } from "@/components/domain/record-form";
import { Input, LabelledField } from "@/components/ui/field";
import { LazyDisclosure } from "@/components/ui/lazy-disclosure";
import { fieldMessage } from "@/lib/messages";

/**
 * Completes the supplier / description a quick expense left blank at the pump.
 * Money facts stay frozen; only these two fields move.
 *
 * The summary names what is missing where the page can tell: an expense with
 * no supplier offers to add the supplier, because "Compléter" on every record
 * read as a to-do on expenses that were complete. With a supplier already
 * named, it keeps the general word.
 */
export function ExpenseDetailsForm({
  expenseId,
  description,
  supplier,
  variant = "details",
}: {
  expenseId: string;
  description: string;
  supplier: string | null;
  variant?: "details" | "supplier";
}) {
  const t = useTranslations();

  return (
    <LazyDisclosure
      testId="expense-details"
      summary={t(variant === "supplier" ? "expense.addSupplier" : "expense.completeLater")}
      tone="quiet"
      icon="edit"
    >
      <RecordForm
        action={completeExpenseDetails}
        submitLabel={t("common.save")}
        successLabel={t("expense.detailsUpdated")}
      >
        {(errors) => (
          <div className="flex flex-col gap-3">
            <input type="hidden" name="id" value={expenseId} />
            {/* A description of nothing but spaces passes the browser's own
                `required` and is refused by the schema, so the refusal is
                bound rather than left to disappear. */}
            <LabelledField
              label={t("field.description")}
              error={fieldMessage(t, errors, "description")}
              render={(control) => (
                <Input {...control} name="description" required defaultValue={description} />
              )}
            />
            <LabelledField
              label={t("common.optional", { label: t("field.supplier") })}
              render={(control) => (
                <Input
                  {...control}
                  name="supplier"
                  defaultValue={supplier ?? ""}
                  maxLength={200}
                  data-testid="expense-supplier"
                />
              )}
            />
            <ChangeReasonField error={errors.reason} />
          </div>
        )}
      </RecordForm>
    </LazyDisclosure>
  );
}
