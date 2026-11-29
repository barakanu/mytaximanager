import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { ExpenseCategory, isMemberOf } from "@mtm/domain";
import {
  accountBalances,
  calendarBounds,
  listExpenses,
  payableStandDowns,
  selectableMotorcycles,
} from "@mtm/services";
import { requireManagerPage } from "@/lib/session";
import { firstParam, idParam, resolveDayParam } from "@/lib/search-params";
import { FormPage } from "@/components/layout/form-page";
import { OnThisDevice } from "@/features/offline/on-this-device";
import { SectionHeader } from "@/components/ui/page";
import { RecordList } from "@/components/ui/record-row";
import { ExpenseForm } from "@/features/expenses/expense-form";
import { ExpenseRow } from "@/features/expenses/expense-row";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("expense");
  return { title: t("newTitle") };
}

/**
 * How many of the latest expenses are drawn under the form: enough to find the
 * one just saved and the one before it, few enough that the form stays the page.
 */
const RECENT_EXPENSES = 3;

/**
 * Recording an expense, on a page of its own.
 *
 * The form used to sit folded above the list it adds to, in a card holding
 * nothing but a summary line. Here it has a title, a way back and an address
 * a manager can be sent to. The entry itself still goes through the on-device
 * queue: a cost paid at a garage with no signal lands once the network does.
 *
 * Under the form, the last few expenses, each opening its page. A receipt
 * cannot be photographed before its expense has a server id — the queue does
 * not carry an attachment for a record that does not exist yet — so the way
 * to shorten that journey is to put the saved expense one tap from here rather
 * than three screens away. Above the form, what is still on the device, so an
 * entry that has not arrived yet is not typed a second time.
 *
 * The manager's alone: a partner who opens the address is shown the list
 * instead, the same way the settings answer a reader who is not the manager.
 *
 * Opened from somewhere that knows what the cost is — a motorcycle back from
 * the garage offers its repair bill — the form starts on it:
 * `?motorcycle=&standDown=&category=`, each ignored when it names nothing the
 * form offers.
 */
export default async function NewExpensePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireManagerPage("/expenses");

  const { today, start } = await calendarBounds();
  const [t, motorcycles, recent, balances, payable, query] = await Promise.all([
    getTranslations(),
    selectableMotorcycles(today),
    listExpenses({ limit: RECENT_EXPENSES }),
    // What each account holds at the end of today: a payment that would take
    // one below zero is warned about before it is saved.
    accountBalances(today),
    // What a repair cost may say it paid for.
    payableStandDowns(today),
    searchParams,
  ]);
  const category = firstParam(query.category);
  const opening = {
    ...(category !== undefined && isMemberOf(ExpenseCategory, category) ? { category } : {}),
    ...optional("motorcycleId", idParam(query.motorcycle, motorcycles)),
    ...optional("standDownId", idParam(query.standDown, payable)),
    ...(firstParam(query.day) ? { day: resolveDayParam(query.day, today, start) } : {}),
  };

  return (
    <FormPage
      title={t("expense.newTitle")}
      back={{ href: "/expenses", screen: t("nav.expenses") }}
      aside={<OnThisDevice ownerId={user.id} kinds={["expense"]} />}
      after={
        recent.length > 0 ? (
          <section className="flex flex-col gap-3" data-testid="recent-expenses">
            <SectionHeader
              title={t("expense.recent")}
              description={t("expense.receiptHint")}
              level={2}
            />
            <RecordList label={t("expense.recent")}>
              {recent.map((expense) => (
                <ExpenseRow key={expense.id} expense={expense} testId="recent-expense" />
              ))}
            </RecordList>
          </section>
        ) : null
      }
    >
      <ExpenseForm
        today={today}
        motorcycles={motorcycles}
        balances={balances}
        payable={payable}
        opening={opening}
      />
    </FormPage>
  );
}

/** A field of the form's opening, only when the address named one it offers. */
function optional<Key extends string>(
  key: Key,
  value: string | undefined,
): Partial<Record<Key, string>> {
  return value === undefined ? {} : ({ [key]: value } as Record<Key, string>);
}
