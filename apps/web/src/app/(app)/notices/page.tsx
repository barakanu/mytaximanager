import type { Metadata } from "next";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { formatMoney } from "@mtm/domain";
import { accountNotices, type AccountNoticeView } from "@mtm/services";
import { markNoticeRead, markNoticesRead } from "@/app/actions/notices";
import { noticeHref } from "@/lib/routes";
import { requireUser } from "@/lib/session";
import { ActionForm, PendingSubmit } from "@/components/ui/action-form";
import { Page, PageHeader } from "@/components/ui/page";
import { TextLink } from "@/components/ui/text-link";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("notices");
  return { title: t("title") };
}

/** Billing facts already mailed, where the person can read them and mark them read. */
export default async function NoticesPage() {
  const user = await requireUser();
  const t = await getTranslations("notices");
  const locale = await getLocale();
  const format = await getFormatter();
  const notices = await accountNotices(user.id);
  const unread = notices.some((notice) => notice.readAt === null);
  return (
    <Page width="narrow">
      <PageHeader title={t("title")} description={t("lead")} />
      {unread ? (
        <ActionForm action={markNoticesRead}>
          <PendingSubmit variant="secondary" size="sm">
            {t("markAll")}
          </PendingSubmit>
        </ActionForm>
      ) : null}
      {notices.length === 0 ? (
        <p className="text-ink-muted text-sm" data-testid="notices-empty">
          {t("empty")}
        </p>
      ) : (
        <ul className="flex flex-col gap-3" data-testid="notices">
          {notices.map((notice) => (
            <li
              key={notice.id}
              className="border-line bg-surface-1 rounded-panel flex flex-col gap-2 border px-4 py-3"
              data-read={notice.readAt !== null}
            >
              <p className="text-ink text-sm">{sentence(t, notice, locale, format)}</p>
              <span className="flex items-center justify-between gap-3">
                <TextLink href={noticeHref(notice.href)}>{t("openTarget")}</TextLink>
                {notice.readAt ? (
                  <span className="text-ink-faint text-xs">{t("read")}</span>
                ) : (
                  <ActionForm action={markNoticeRead}>
                    <input type="hidden" name="id" value={notice.id} />
                    <PendingSubmit variant="ghost" size="sm">
                      {t("markRead")}
                    </PendingSubmit>
                  </ActionForm>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Page>
  );
}

function sentence(
  t: Awaited<ReturnType<typeof getTranslations<"notices">>>,
  notice: AccountNoticeView,
  locale: string,
  format: Awaited<ReturnType<typeof getFormatter>>,
): string {
  const through = notice.throughOn ? format.dateTime(notice.throughOn, "dayLong") : "";
  const amount =
    notice.amount !== null && notice.currencyCode
      ? formatMoney(notice.amount, { code: notice.currencyCode, minorUnitExponent: 0 }, locale)
      : "";
  switch (notice.kind) {
    case "paymentConfirmed":
      return t("paymentConfirmed", {
        fleet: notice.fleetName ?? "",
        amount,
        through,
      });
    case "paymentRejected":
      return t("paymentRejected", {
        fleet: notice.fleetName ?? "",
        amount,
        note: notice.note ?? "",
      });
    case "trialExtended":
      return t("trialExtended", { fleet: notice.fleetName ?? "", through });
    case "trialEnding":
      return t("trialEnding", { days: notice.days ?? 0 });
    case "trialEnded":
      return t("trialEnded");
    case "trialLapsed":
      return t("trialLapsed", { days: notice.days ?? 0 });
    case "paidEnding":
      return t("paidEnding", { days: notice.days ?? 0 });
    case "paidEnded":
      return t("paidEnded");
    case "paidLapsed":
      return t("paidLapsed", { days: notice.days ?? 0 });
  }
}
