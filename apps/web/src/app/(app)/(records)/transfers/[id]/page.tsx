import type { Metadata } from "next";
import { MOVEMENT } from "@/features/records/kinds/movement";
import {
  MoneyRecordPage,
  type RecordPageProps,
  recordMetadata,
} from "@/features/records/money-record-page";

export function generateMetadata(): Promise<Metadata> {
  return recordMetadata(MOVEMENT);
}

/** A movement between the accounts, on its own page (`MoneyRecordPage`). */
export default function TransferPage(props: RecordPageProps) {
  return <MoneyRecordPage kind={MOVEMENT} {...props} />;
}
