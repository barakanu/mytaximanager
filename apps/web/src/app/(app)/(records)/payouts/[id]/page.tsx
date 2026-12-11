import type { Metadata } from "next";
import { PAYOUT } from "@/features/records/kinds/payout";
import {
  MoneyRecordPage,
  type RecordPageProps,
  recordMetadata,
} from "@/features/records/money-record-page";

export function generateMetadata(): Promise<Metadata> {
  return recordMetadata(PAYOUT);
}

/** A distribution to a partner, on its own page (`MoneyRecordPage`). */
export default function PayoutPage(props: RecordPageProps) {
  return <MoneyRecordPage kind={PAYOUT} {...props} />;
}
