import type { Metadata } from "next";
import { DEBT } from "@/features/records/kinds/debt";
import {
  MoneyRecordPage,
  type RecordPageProps,
  recordMetadata,
} from "@/features/records/money-record-page";

export function generateMetadata(): Promise<Metadata> {
  return recordMetadata(DEBT);
}

/** A debt, on its own page (`MoneyRecordPage`). */
export default function DebtRecordPage(props: RecordPageProps) {
  return <MoneyRecordPage kind={DEBT} {...props} />;
}
