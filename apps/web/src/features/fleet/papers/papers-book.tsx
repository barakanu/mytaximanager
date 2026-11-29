import type { ReactNode } from "react";
import type { Route } from "next";
import { getTranslations } from "next-intl/server";
import type { BusinessDay } from "@mtm/domain";
import type {
  DriverPaperBook,
  DriverPaperRecord,
  MotorcyclePaperState,
  PaperBook,
  PaperRecord,
} from "@mtm/services";
import { EmptyState, Page, PageHeader } from "@/components/ui/page";
import { RecordList } from "@/components/ui/record-row";
import { Card, CardBody } from "@/components/ui/card";
import { Disclosure } from "@/components/ui/disclosure";
import { LazyDisclosure } from "@/components/ui/lazy-disclosure";
import { PaperForm } from "./paper-form";
import { PaperRow } from "./paper-row";

/**
 * The papers one motorcycle or one driver rides under: current kinds, the
 * papers those replaced, and the form that records another.
 */
export async function PapersBook({
  back,
  eyebrow,
  title,
  description,
  today,
  papers,
  book,
  canWrite,
  noneHelp,
  missing,
  initial,
  ...holder
}: {
  back: { href: Route; screen: string; testId: string };
  eyebrow?: string;
  title: string;
  description: string;
  today: BusinessDay;
  papers: readonly (PaperRecord | DriverPaperRecord)[];
  book: PaperBook | DriverPaperBook;
  canWrite: boolean;
  noneHelp: string;
  missing: string;
  initial?: { readonly kind: string; readonly issuedOn: BusinessDay | null };
} & ({ motorcycleId: string } | { driverId: string })) {
  const t = await getTranslations();
  const byId = new Map(papers.map((paper) => [paper.id, paper]));
  const form = (open: boolean): ReactNode =>
    "motorcycleId" in holder ? (
      <PaperForm
        motorcycleId={holder.motorcycleId}
        today={today}
        initial={open ? initial : undefined}
      />
    ) : (
      <PaperForm driverId={holder.driverId} today={today} initial={open ? initial : undefined} />
    );

  return (
    <Page width="medium">
      <PageHeader
        back={back}
        title={title}
        description={description}
        {...(eyebrow !== undefined ? { eyebrow } : {})}
      />

      {papers.length === 0 ? (
        <EmptyState title={t("paper.none")} {...(canWrite ? { description: noneHelp } : {})} />
      ) : (
        <RecordList label={t("paper.many")} testId="papers">
          {book.current.map((state) => (
            <PaperLine
              key={state.paperId ?? state.kind}
              state={state}
              paper={state.paperId ? byId.get(state.paperId) : undefined}
              today={today}
              canWrite={canWrite}
              missing={missing}
              {...holder}
            />
          ))}
        </RecordList>
      )}

      {book.earlier.length > 0 ? (
        <LazyDisclosure
          testId="papers-archive"
          tone="quiet"
          icon="archive"
          summary={t("paper.archive", { count: book.earlier.length })}
        >
          <RecordList testId="earlier-papers">
            {book.earlier.map((state) => (
              <PaperLine
                key={state.paperId ?? state.kind}
                state={state}
                paper={state.paperId ? byId.get(state.paperId) : undefined}
                today={today}
                canWrite={canWrite}
                missing={missing}
                muted
                {...holder}
              />
            ))}
          </RecordList>
        </LazyDisclosure>
      ) : null}

      {canWrite ? (
        <Card>
          <CardBody>
            {papers.length === 0 || initial !== undefined ? (
              <div id="new-paper" className="scroll-mt-20">
                <Disclosure summary={t("paper.addTitle")} icon="plus" defaultOpen>
                  {form(true)}
                </Disclosure>
              </div>
            ) : (
              <LazyDisclosure
                summary={t("paper.addTitle")}
                icon="plus"
                testId="add-paper-disclosure"
              >
                {form(false)}
              </LazyDisclosure>
            )}
          </CardBody>
        </Card>
      ) : null}
    </Page>
  );
}

function PaperLine({
  state,
  paper,
  today,
  canWrite,
  missing,
  muted = false,
  ...holder
}: {
  state: MotorcyclePaperState | DriverPaperBook["current"][number];
  paper: PaperRecord | DriverPaperRecord | undefined;
  today: BusinessDay;
  canWrite: boolean;
  missing: string;
  muted?: boolean;
} & ({ motorcycleId: string } | { driverId: string })) {
  const shared = { state, paper, today, isManager: canWrite, missing, muted };
  return "motorcycleId" in holder ? (
    <PaperRow {...shared} motorcycleId={holder.motorcycleId} />
  ) : (
    <PaperRow {...shared} driverId={holder.driverId} />
  );
}
