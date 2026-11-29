import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/session";
import { MOST_ROWS } from "@/lib/accumulated-pages";
import { loadRecord } from "@/lib/load-record";
import { DRIVER_PAPER_KINDS, isFleetManager } from "@mtm/domain";
import {
  currentBusinessDay,
  driverPaperBook,
  fleetSettings,
  getDriver,
  listDriverPapers,
} from "@mtm/services";
import { PapersBook } from "@/features/fleet/papers/papers-book";
import { driverHref } from "@/lib/routes";
import { driverName } from "@/lib/names";
import { type SearchValue, firstParam, resolveDayParam } from "@/lib/search-params";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("paper");
  return { title: t("many") };
}

/**
 * The papers one driver rides under, and whether each still covers them.
 *
 * The first row is the licence — present or, pointedly, not — because that
 * is the question this screen exists for.
 */
export default async function DriverPapersPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, SearchValue>>;
}) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const user = await requireUser();
  const today = await currentBusinessDay();
  const driver = await loadRecord(id, (driverId) => getDriver(driverId, today));
  const [papers, settings, t] = await Promise.all([
    listDriverPapers(driver.id, MOST_ROWS),
    fleetSettings(),
    getTranslations(),
  ]);
  const asked = DRIVER_PAPER_KINDS.find((kind) => kind === firstParam(query.kind));
  const anonymised = driver.anonymizedAt !== null;
  const name = driverName(anonymised ? "" : driver.name, t);

  return (
    <PapersBook
      back={{ href: driverHref(driver.id), screen: name, testId: "back-to-driver" }}
      title={t("paper.driverPageTitle", { name })}
      description={t("paper.pageHelp")}
      today={today}
      papers={papers}
      book={driverPaperBook(papers, today, settings)}
      canWrite={isFleetManager(user.role) && !anonymised}
      noneHelp={t("paper.driverNoneHelp")}
      missing={t("paper.noLicence")}
      driverId={driver.id}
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
