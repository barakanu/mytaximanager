import type { Metadata } from "next";
import { getFormatter, getTranslations } from "next-intl/server";
import { platformFeedback } from "@mtm/services";
import { requirePlatformOperator } from "@/lib/session";
import { Page, PageHeader } from "@/components/ui/page";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("admin");
  return { title: t("feedbackTitle") };
}

/** Notes managers sent, newest first. */
export default async function AdminFeedbackPage() {
  const operator = await requirePlatformOperator();
  const t = await getTranslations("admin");
  const format = await getFormatter();
  const notes = await platformFeedback(operator.id);
  return (
    <Page>
      <PageHeader title={t("feedbackTitle")} description={t("feedbackLead")} />
      {notes.length === 0 ? (
        <p className="text-ink-muted text-sm" data-testid="feedback-empty">
          {t("feedbackEmpty")}
        </p>
      ) : (
        <ul className="flex flex-col gap-3" data-testid="feedback-list">
          {notes.map((note) => (
            <li
              key={note.id}
              className="border-line bg-surface-1 rounded-panel flex flex-col gap-1 border px-4 py-3"
            >
              <p className="text-ink text-sm font-medium">
                {t("feedbackFrom", {
                  name: note.authorName,
                  fleet: note.fleetName,
                  reference: note.fleetReference,
                })}
              </p>
              <p className="text-ink-faint text-xs">
                {format.dateTime(note.createdAt, "instantShortWithTime")}
              </p>
              <p className="text-ink text-sm whitespace-pre-wrap">{note.body}</p>
            </li>
          ))}
        </ul>
      )}
    </Page>
  );
}
