import { getFormatter, getTranslations } from "next-intl/server";
import type { Actor, ConnectionEventView } from "@mtm/services";
import { listConnectionHistory } from "@mtm/services";
import { deviceName } from "@/lib/device-name";
import { translateMessage } from "@/lib/messages";
import { Badge } from "@/components/ui/badge";
import { Icon } from "@/components/ui/icon";
import { Inset } from "@/components/ui/inset";
import { LazyDisclosure } from "@/components/ui/lazy-disclosure";
import { EmptyState } from "@/components/ui/page";
import { RecordList, RecordRow } from "@/components/ui/record-row";

/**
 * Recent successful sign-ins and unlocks for one account.
 *
 * Own history on Security; a manager reading an account sees its history as
 * well. Rows that open nothing: there is no page behind a connection, and no
 * control that deletes one — the trail is append-only. The card or the fold
 * around the list is the caller's.
 */
export async function EntityConnectionHistory({
  accountId,
  viewer,
  embedded = false,
}: {
  accountId: string;
  /** Who is reading: the account itself, or a fleet manager. */
  viewer: Actor;
  /** Fold into a disclosure when it sits among an account's other sections. */
  embedded?: boolean;
}) {
  const events = await listConnectionHistory(accountId, viewer);
  const t = await getTranslations("settings");
  const list = <ConnectionHistoryList events={events} />;
  if (!embedded) return list;
  return (
    <LazyDisclosure
      summary={t("connectionHistory")}
      icon="device"
      tone="quiet"
      testId="connection-history"
    >
      <Inset>{list}</Inset>
    </LazyDisclosure>
  );
}

async function ConnectionHistoryList({ events }: { events: readonly ConnectionEventView[] }) {
  const t = await getTranslations();
  const format = await getFormatter();

  if (events.length === 0) {
    return <EmptyState compact title={t("settings.connectionHistoryEmpty")} />;
  }

  return (
    <RecordList label={t("settings.connectionHistory")} testId="connection-history-list">
      {events.map((event) => {
        const device = deviceName(t, event.userAgent);
        const detail = event.ipAddress
          ? translateMessage(t, "settings.connectionFromIp", {
              device,
              ip: event.ipAddress,
            })
          : translateMessage(t, "settings.connectionFromDevice", { device });

        return (
          <RecordRow
            key={event.id}
            testId="connection-event"
            leading={<Icon name="device" size="1.1rem" className="text-ink-faint" />}
            title={format.dateTime(event.occurredAt, "instantNumeric")}
            meta={detail}
            badge={
              // Neutral either way: a sign-in and an unlock are kinds of
              // connection, told apart by their word, not by a colour.
              <Badge tone="neutral">
                {t(
                  event.kind === "UNLOCK"
                    ? "settings.connectionUnlock"
                    : "settings.connectionSignIn",
                )}
              </Badge>
            }
          />
        );
      })}
    </RecordList>
  );
}
