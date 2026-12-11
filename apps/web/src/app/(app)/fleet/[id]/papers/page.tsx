import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/session";
import { MOST_ROWS } from "@/lib/accumulated-pages";
import { loadRecord } from "@/lib/load-record";
import { PAPER_KINDS, isFleetManager } from "@mtm/domain";
import {
  currentBusinessDay,
  fleetSettings,
  getMotorcycle,
  listPapers,
  paperBook,
} from "@mtm/services";
import { joinParts } from "@/components/domain/row-parts";
import { PapersBook } from "@/features/fleet/papers/papers-book";
import { motorcycleHref } from "@/lib/routes";
import { type SearchValue, firstParam, resolveDayParam } from "@/lib/search-params";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("paper");
  return { title: t("many") };
}

/**
 * The papers one motorcycle rides under, and whether each still covers it.
 *
 * The first row is the insurance — present or, pointedly, not — because that
 * is the question this screen exists for. Opened as `?kind=INSURANCE&issuedOn=…`
 * — from an insurance expense just saved — the form to record a new paper
 * stands open, filled with what the expense already said.
 */
export default async function MotorcyclePapersPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, SearchValue>>;
}) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const user = await requireUser();
  const today = await currentBusinessDay();
  const motorcycle = await loadRecord(id, (motorcycleId) => getMotorcycle(motorcycleId, today));
  const [papers, settings, t] = await Promise.all([
    listPapers(motorcycle.id, MOST_ROWS),
    fleetSettings(),
    getTranslations(),
  ]);
  const asked = PAPER_KINDS.find((kind) => kind === firstParam(query.kind));
  const identity = joinParts(t("common.separator"), [
    motorcycle.make,
    motorcycle.model,
    motorcycle.plate,
  ]);

  return (
    <PapersBook
      back={{
        href: motorcycleHref(motorcycle.id),
        screen: t("motorcycle.label", { number: motorcycle.number }),
        testId: "back-to-motorcycle",
      }}
      {...(identity ? { eyebrow: identity } : {})}
      title={t("paper.pageTitle", { number: motorcycle.number })}
      description={t("paper.pageHelp")}
      today={today}
      papers={papers}
      book={paperBook(papers, today, settings)}
      canWrite={isFleetManager(user.role)}
      noneHelp={t("paper.noneHelp")}
      missing={t("paper.noInsurance")}
      motorcycleId={motorcycle.id}
      {...(asked
        ? {
            initial: {
              kind: asked,
              issuedOn: query.issuedOn ? resolveDayParam(query.issuedOn, today, null) : null,
            },
          }
        : {})}
    />
  );
}
