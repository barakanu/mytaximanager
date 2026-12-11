import { useTranslations } from "next-intl";
import { Icon } from "@/components/ui/icon";
import { textLinkClass } from "@/components/ui/text-link";
import { cn } from "@/lib/cn";

/**
 * Handing someone the personal data held about them.
 *
 * A plain download link rather than a form: the route answers with the file
 * itself, and the settings screen and the drivers screen both offer it — an
 * account asks for its own, a driver's is asked for on their behalf.
 *
 * Drawn as the text links elsewhere are, underlined at rest: grey text with
 * no underline read as a caption on three screens, and a control nobody can
 * tell is one is not offered at all.
 */
export function PersonalDataExportLink({ kind, id }: { kind: "user" | "driver"; id: string }) {
  const t = useTranslations("settings");
  return (
    <a
      className={cn(textLinkClass({ tone: "quiet", standalone: true }), "text-ink-muted")}
      href={`/api/privacy/export?kind=${kind}&id=${encodeURIComponent(id)}`}
      download
    >
      <Icon name="download" size="1.05em" />
      {t("exportPersonalData")}
    </a>
  );
}
