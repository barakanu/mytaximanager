import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { FleetStatus } from "@mtm/domain";
import { type PlatformFleet, platformFleets } from "@mtm/services";
import { requirePlatformOperator } from "@/lib/session";
import { Page, PageHeader } from "@/components/ui/page";
import { Segmented } from "@/components/ui/segmented";
import { SearchForm } from "@/components/ui/search-form";
import { hrefWith } from "@/lib/routes";
import { FleetRows } from "@/features/platform/fleet-rows";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("admin");
  return { title: t("fleetsTitle") };
}

const STATES = ["all", "trial", "paying", "closed"] as const;
type State = (typeof STATES)[number];

/** Each filter's words, by its catalogue key under `admin`. */
const STATE_LABELS = {
  all: "filter.all",
  trial: "filter.trial",
  paying: "filter.paying",
  closed: "filter.closed",
} as const satisfies Record<State, string>;

function inState(fleet: PlatformFleet, state: State): boolean {
  if (state === "trial") return fleet.mayWrite && fleet.status === FleetStatus.TRIAL;
  if (state === "paying") return fleet.mayWrite && fleet.status === FleetStatus.ACTIVE;
  if (state === "closed") return !fleet.mayWrite;
  return true;
}

/** Every fleet, newest first, filtered by where it stands and found by name or reference. */
export default async function AdminFleetsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const operator = await requirePlatformOperator();
  const t = await getTranslations("admin");
  const params = await searchParams;
  const state = (STATES as readonly string[]).includes(String(params.state))
    ? (params.state as State)
    : "all";
  const query = typeof params.q === "string" ? params.q.trim().toLowerCase() : "";
  const fleets = (await platformFleets(operator.id)).filter(
    (fleet) =>
      inState(fleet, state) &&
      (!query ||
        fleet.name.toLowerCase().includes(query) ||
        fleet.reference.toLowerCase().includes(query) ||
        fleet.managers.some(
          (manager) =>
            manager.name.toLowerCase().includes(query) ||
            (manager.email ?? "").includes(query) ||
            (manager.username ?? "").includes(query),
        )),
  );

  return (
    <Page>
      <PageHeader
        title={t("fleetsTitle")}
        controls={
          <div className="flex flex-col gap-3">
            <SearchForm
              action="/admin/fleets"
              q={query}
              placeholder={t("searchFleets")}
              extra={{ state: state === "all" ? undefined : state }}
            />
            <Segmented
              label={t("fleetsTitle")}
              options={STATES.map((value) => ({
                key: value,
                href: hrefWith("/admin/fleets", {
                  state: value === "all" ? undefined : value,
                  q: query || undefined,
                }),
                label: t(STATE_LABELS[value]),
                current: value === state,
              }))}
            />
          </div>
        }
      />
      <FleetRows
        fleets={fleets}
        label={t("fleetsTitle")}
        empty={t("fleetsEmpty")}
        testId="fleets"
      />
    </Page>
  );
}
