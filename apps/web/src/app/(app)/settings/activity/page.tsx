import { getTranslations } from "next-intl/server";
import type { Metadata, Route } from "next";
import {
  listActivity,
  listManagedAccounts,
  operatingTerms,
  type ActivityScope,
} from "@mtm/services";
import { requireManagerPage } from "@/lib/session";
import { FilterChip } from "@/components/ui/filter-chip";
import { LoadMore } from "@/components/ui/load-more";
import { Notice, Page, PageHeader } from "@/components/ui/page";
import { Segmented } from "@/components/ui/segmented";
import { ActivityJournal } from "@/features/audit/activity-journal";
import { ActivityPersonMenu } from "@/features/audit/activity-person-menu";
import { MOST_ROWS, accumulatedPage } from "@/lib/accumulated-pages";
import { hrefWith } from "@/lib/routes";
import { accountName } from "@/lib/names";
import { firstParam, idParam } from "@/lib/search-params";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("settings");
  return { title: t("activity") };
}

const SCOPES = ["all", "books", "fleet", "access"] as const satisfies readonly ActivityScope[];

function activityScope(value: string | undefined): ActivityScope {
  return value === "books" || value === "fleet" || value === "access" ? value : "all";
}

/**
 * The manager's journal of acts: who did what, from where, and when.
 *
 * The list is the screen. Filters live in the URL. Each row opens the fiche.
 * First money postings stay on the cash book; this is the cross-cutting trail.
 */
export default async function ActivitySettingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireManagerPage("/settings");
  const t = await getTranslations();
  const params = await searchParams;
  const scope = activityScope(firstParam(params.scope));
  const through = firstParam(params.through);
  const [accounts, terms] = await Promise.all([listManagedAccounts(user), operatingTerms()]);
  const personId = idParam(params.person, accounts);

  const page = await accumulatedPage(through, (request) =>
    listActivity(user, {
      ...request,
      ...(scope === "all" ? {} : { scope }),
      ...(personId ? { personId } : {}),
    }),
  );

  const query = {
    scope: scope === "all" ? undefined : scope,
    person: personId,
  };
  const withParams = (changes: Record<string, string | undefined>): Route =>
    hrefWith("/settings/activity", { ...query, ...changes });

  const person = accounts.find((account) => account.id === personId);
  const empty =
    scope !== "all" || personId ? t("settings.activityEmptyFiltered") : t("settings.activityEmpty");

  return (
    <Page width="narrow">
      <PageHeader
        back={{ href: "/settings", screen: t("settings.title") }}
        title={t("settings.activity")}
        description={t("settings.activityHelp")}
        controls={
          <div className="flex flex-wrap items-center gap-2">
            <Segmented
              label={t("settings.activityScope")}
              size="sm"
              options={SCOPES.map((value) => ({
                key: value,
                href: withParams({ scope: value === "all" ? undefined : value }),
                label: t(
                  value === "books"
                    ? "settings.activityBooks"
                    : value === "fleet"
                      ? "settings.activityFleet"
                      : value === "access"
                        ? "settings.activityAccess"
                        : "settings.activityAll",
                ),
                current: scope === value,
              }))}
            />
            {accounts.length > 1 ? (
              <ActivityPersonMenu
                accounts={accounts.map((account) => ({
                  id: account.id,
                  name: accountName(account.name, t),
                }))}
                current={personId}
                href={(id) => withParams({ person: id })}
                allLabel={t("settings.activityEveryone")}
                label={t("settings.activityPerson")}
              />
            ) : null}
          </div>
        }
      />

      {person ? (
        <FilterChip
          href={withParams({ person: undefined })}
          label={accountName(person.name, t)}
          removeLabel={t("common.removeFilter", { filter: accountName(person.name, t) })}
        />
      ) : null}

      {page.truncated ? (
        <Notice tone="info">{t("common.latestRowsLeftOff", { count: MOST_ROWS })}</Notice>
      ) : null}

      <ActivityJournal
        events={page.rows}
        viewerId={user.id}
        timeZone={terms.timeZone}
        empty={empty}
      />

      <LoadMore
        next={page.next ? withParams({ through: page.next }) : null}
        back={through ? withParams({ through: undefined }) : null}
        shown={page.rows.length}
      />
    </Page>
  );
}
