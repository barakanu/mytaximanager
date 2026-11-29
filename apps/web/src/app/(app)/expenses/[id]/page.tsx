import type { Metadata } from "next";
import { EXPENSE } from "@/features/records/kinds/expense";
import {
  MoneyRecordPage,
  type RecordPageProps,
  recordMetadata,
} from "@/features/records/money-record-page";

export function generateMetadata(): Promise<Metadata> {
  return recordMetadata(EXPENSE);
}

/** An expense, on its own page (`MoneyRecordPage`). */
export default function ExpenseRecordPage(props: RecordPageProps) {
  return <MoneyRecordPage kind={EXPENSE} {...props} />;
}
