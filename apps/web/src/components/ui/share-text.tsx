import { CopyText } from "@/components/ui/copy-text";
import { whatsappChatHref, whatsappShareHref } from "@/lib/whatsapp";
import { cn } from "@/lib/cn";

/**
 * Copy to the clipboard, and open WhatsApp with the same text — the two ways
 * a manager sends the day's report to a partner, or a driver their account.
 * With a telephone, WhatsApp opens the conversation with that number;
 * without, the manager picks it.
 */
export function ShareText({
  text,
  label,
  copiedLabel,
  failedLabel,
  selectAndCopyLabel,
  whatsappLabel,
  testId,
  className,
  compact = false,
  phone = null,
}: {
  text: string;
  label: string;
  copiedLabel: string;
  failedLabel: string;
  selectAndCopyLabel: string;
  whatsappLabel: string;
  testId?: string | undefined;
  className?: string | undefined;
  compact?: boolean;
  phone?: string | null;
}) {
  return (
    <div className={cn("inline-flex flex-wrap items-center gap-3 print:hidden", className)}>
      <CopyText
        text={text}
        label={label}
        copiedLabel={copiedLabel}
        failedLabel={failedLabel}
        selectAndCopyLabel={selectAndCopyLabel}
        testId={testId}
        compact={compact}
      />
      <a
        className="text-ink inline-flex min-h-11 items-center underline"
        href={phone ? whatsappChatHref(phone, text) : whatsappShareHref(text)}
        target="_blank"
        rel="noreferrer"
        data-testid={testId ? `${testId}-whatsapp` : undefined}
      >
        {whatsappLabel}
      </a>
    </div>
  );
}
