import type { Metadata } from "next";
import { REPAYMENT } from "@/features/records/kinds/repayment";
import {
  MoneyRecordPage,
  type RecordPageProps,
  recordMetadata,
} from "@/features/records/money-record-page";

export function generateMetadata(): Promise<Metadata> {
  return recordMetadata(REPAYMENT);
}

/** A repayment on a debt, on its own page (`MoneyRecordPage`). */
export default function RepaymentPage(props: RecordPageProps) {
  return <MoneyRecordPage kind={REPAYMENT} {...props} />;
}
