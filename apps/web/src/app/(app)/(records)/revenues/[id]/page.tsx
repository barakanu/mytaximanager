import type { Metadata } from "next";
import { REVENUE } from "@/features/records/kinds/revenue";
import {
  MoneyRecordPage,
  type RecordPageProps,
  recordMetadata,
} from "@/features/records/money-record-page";

export function generateMetadata(): Promise<Metadata> {
  return recordMetadata(REVENUE);
}

/** A day's takings for one motorcycle, on its own page (`MoneyRecordPage`). */
export default function RevenuePage(props: RecordPageProps) {
  return <MoneyRecordPage kind={REVENUE} {...props} />;
}
