import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import type { CardState } from "@/features/today/use-day-entries";

/**
 * Where the slip's entry stands, as this device can tell: recorded, being
 * sent, kept on the device, refused, or not recorded yet. "On this device" is
 * not "recorded", and a manager who cannot tell the two apart records the
 * same day twice.
 */
export function CardBadge({ state }: { state: CardState }) {
  const t = useTranslations();
  switch (state.kind) {
    case "recorded":
      return (
        <Badge tone="positive" icon="check">
          {t("today.recorded")}
        </Badge>
      );
    case "sending":
      return (
        <Badge tone="info" icon="sync">
          {t("sync.syncing")}
        </Badge>
      );
    case "held":
    case "onDevice":
      return (
        <Badge tone="info" icon="offline">
          <span data-testid="saved-on-device">{t("today.savedOnDevice")}</span>
        </Badge>
      );
    case "open":
      // Not recorded yet says itself — the card still holds the buttons that
      // record it — so only a refusal is written here.
      return state.refusal ? (
        <Badge tone="critical" icon="alert">
          {t("today.refusedOnSync")}
        </Badge>
      ) : null;
  }
}
