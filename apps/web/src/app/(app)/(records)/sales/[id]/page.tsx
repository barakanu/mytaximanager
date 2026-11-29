import type { Metadata } from "next";
import { SALE } from "@/features/records/kinds/sale";
import {
  MoneyRecordPage,
  type RecordPageProps,
  recordMetadata,
} from "@/features/records/money-record-page";

export function generateMetadata(): Promise<Metadata> {
  return recordMetadata(SALE);
}

/** A motorcycle's sale, on its own page (`MoneyRecordPage`). */
export default function SalePage(props: RecordPageProps) {
  return <MoneyRecordPage kind={SALE} {...props} />;
}
