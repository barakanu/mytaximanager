import { getTranslations } from "next-intl/server";
import { unreadAccountNoticeCount } from "@mtm/services";
import { Notice } from "@/components/ui/page";
import { TextLink } from "@/components/ui/text-link";

/** Points at unread billing notices. Quiet when there are none. */
export async function NoticesBanner({ userId }: { readonly userId: string }) {
  const unread = await unreadAccountNoticeCount(userId);
  if (unread === 0) return null;
  const t = await getTranslations("notices");
  return (
    <Notice tone="info" testId="notices-banner" className="mb-4">
      <span className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
        <span>{t("unread", { count: unread })}</span>
        <TextLink href="/notices">{t("open")}</TextLink>
      </span>
    </Notice>
  );
}
