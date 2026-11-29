import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { platformAccounts } from "@mtm/services";
import { requirePlatformOperator } from "@/lib/session";
import { Page, PageHeader } from "@/components/ui/page";
import { SearchForm } from "@/components/ui/search-form";
import { AccountRows } from "@/features/platform/account-rows";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("admin");
  return { title: t("accountsTitle") };
}

/** Every account on the platform, whichever fleet holds it, found by handle, address or name. */
export default async function AdminAccountsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const operator = await requirePlatformOperator();
  const t = await getTranslations("admin");
  const params = await searchParams;
  const query = typeof params.q === "string" ? params.q.trim() : "";
  const accounts = await platformAccounts(operator.id, query);

  return (
    <Page>
      <PageHeader
        title={t("accountsTitle")}
        description={t("accountsLead")}
        controls={
          <SearchForm action="/admin/accounts" q={query} placeholder={t("searchAccounts")} />
        }
      />
      <AccountRows
        accounts={accounts}
        label={t("accountsTitle")}
        empty={query ? t("accountsNoMatch") : t("accountsEmpty")}
      />
    </Page>
  );
}
