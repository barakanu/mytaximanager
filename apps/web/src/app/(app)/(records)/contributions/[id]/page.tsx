import type { Metadata } from "next";
import { CONTRIBUTION } from "@/features/records/kinds/contribution";
import {
  MoneyRecordPage,
  type RecordPageProps,
  recordMetadata,
} from "@/features/records/money-record-page";

export function generateMetadata(): Promise<Metadata> {
  return recordMetadata(CONTRIBUTION);
}

/** A partner's apport, on its own page (`MoneyRecordPage`). */
export default function ContributionPage(props: RecordPageProps) {
  return <MoneyRecordPage kind={CONTRIBUTION} {...props} />;
}
