import type { Metadata } from "next";
import { CASH_COUNT } from "@/features/records/kinds/cash-count";
import {
  MoneyRecordPage,
  type RecordPageProps,
  recordMetadata,
} from "@/features/records/money-record-page";

export function generateMetadata(): Promise<Metadata> {
  return recordMetadata(CASH_COUNT);
}

/** A count of one account, on its own page (`MoneyRecordPage`). */
export default function CashCountPage(props: RecordPageProps) {
  return <MoneyRecordPage kind={CASH_COUNT} {...props} />;
}
