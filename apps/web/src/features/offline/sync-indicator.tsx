"use client";

import { useId, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { PendingList, RefusedRow } from "@/features/offline/queue-items";
import { QueueWarnings } from "@/features/offline/queue-warnings";
import { StatusPopover } from "@/features/offline/sync-popover";
import { useSync } from "@/lib/offline/use-sync";
import { badgeStateOf } from "@/features/offline/badge-state";
import { oldestPendingQueuedAt, queueIsStale } from "@/lib/offline/queue-age";
import { useDeviceQueue } from "@/lib/offline/use-device-queue";
import { useStorageDurability } from "@/lib/offline/use-storage-durability";
import type { FlushBlock } from "@mtm/domain/offline/outcome";

/**
 * Shows whether anything is still waiting to reach the server.
 *
 * Silence is only shown when there is genuinely nothing pending: an indicator
 * that says nothing while entries sit in a queue would destroy the trust the
 * whole offline design depends on. A server rejection is worse than pending —
 * the manager must see what was refused and why, and be able to send it again
 * once it is put right, or let it go. And a count is only half an answer: the
 * badge opens onto what the entries are, what holds them, and a way to send
 * them now.
 *
 * The badge's text is a polite live region, kept mounted whatever the state
 * so that a change is announced: a state that changes when the network comes
 * back is exactly the kind of thing a reader is not looking at when it
 * happens. It is a hidden span the visible badge repeats, so the panel a
 * badge opens — interactive, and rewritten as the manager works in it — is
 * never inside the region. No badge text ends with a full stop: it is a state,
 * not a sentence.
 */
export function SyncIndicator({ ownerId }: { ownerId: string }) {
  const t = useTranslations();
  const liveId = useId();
  const {
    connection,
    pending,
    pendingItems,
    refused,
    isFlushing,
    reachable,
    blocked,
    justSettled,
    drain,
    retryRefused,
    discardRefused,
  } = useSync(ownerId);
  const device = useDeviceQueue();
  const durability = useStorageDurability();
  const oldestQueuedAt = oldestPendingQueuedAt(device.entries, device.photos, ownerId);
  const stale = queueIsStale(oldestQueuedAt);
  const [sending, setSending] = useState(false);

  const sendNow = async () => {
    setSending(true);
    try {
      await drain({ force: true });
    } finally {
      setSending(false);
    }
  };

  const warnings = (
    <QueueWarnings durability={durability} oldestQueuedAt={oldestQueuedAt} pending={pending} />
  );

  const list = (sendable: boolean) => (
    <>
      {warnings}
      <PendingList
        items={pendingItems}
        sendable={sendable}
        sending={sending}
        onSend={() => void sendNow()}
      />
    </>
  );

  const state = badgeStateOf({
    connection,
    reachable,
    blocked,
    pending,
    refused: refused.length,
    isFlushing,
    justSettled,
  });

  let text: string;
  let visible: ReactNode;

  switch (state.kind) {
    case "offline":
      // What is waiting matters most exactly when nothing can leave: "offline"
      // alone reads as "nothing to worry about". Nothing to send it with, so
      // no "send now"; the list is still there to be checked against.
      text =
        state.pending > 0
          ? t("sync.offlineWithPending", { count: state.pending })
          : t("sync.offline");
      visible =
        state.pending > 0 ? (
          <StatusPopover
            testId="sync-queue"
            tone="warning"
            icon="offline"
            labelledBy={liveId}
            badge={<span data-testid="sync-offline">{text}</span>}
            title={t("sync.onThisDevice")}
          >
            {list(false)}
          </StatusPopover>
        ) : (
          <span aria-hidden>
            <Badge tone="warning" icon="offline">
              <span data-testid="sync-offline">{text}</span>
            </Badge>
          </span>
        );
      break;
    case "blocked":
      text = t("sync.pending", { count: state.pending });
      visible = (
        <StatusPopover
          testId="sync-blocked"
          tone="critical"
          icon="alert"
          labelledBy={liveId}
          badge={text}
          title={t("sync.failed")}
        >
          <BlockedExplanation blocked={state.blocked} pending={state.pending} />
        </StatusPopover>
      );
      break;
    case "unreachable":
      // Online by the browser's reckoning and yet nothing gets through; the
      // count still has to be there, since what is stuck is the point.
      text = t("sync.unreachableWithPending", { count: state.pending });
      visible = (
        <StatusPopover
          testId="sync-queue"
          tone="critical"
          icon="alert"
          labelledBy={liveId}
          badge={<span data-testid="sync-unreachable">{text}</span>}
          title={t("sync.onThisDevice")}
        >
          {list(true)}
        </StatusPopover>
      );
      break;
    case "refused":
      text = t("sync.rejected", { count: state.count });
      visible = (
        <StatusPopover
          testId="sync-rejected"
          tone="critical"
          icon="alert"
          labelledBy={liveId}
          badge={text}
          title={t("sync.failed")}
        >
          <p className="text-ink-faint mt-1 text-xs">{t("sync.rejectedHelp")}</p>
          <ul className="mt-3 flex max-h-80 flex-col gap-3 overflow-y-auto">
            {refused.map((item) => (
              <RefusedRow
                key={item.id}
                item={item}
                className="border-line border-t pt-3 first:border-t-0 first:pt-0"
                onRetry={() => retryRefused(item)}
                onDiscard={() => discardRefused(item)}
              />
            ))}
          </ul>
        </StatusPopover>
      );
      break;
    case "syncing":
      // The same popover as "pending", so one that is open stays open while a
      // drain runs through it, and "send now" is seen to be doing something.
      text = t("sync.syncing");
      visible = (
        <StatusPopover
          testId="sync-queue"
          tone="info"
          labelledBy={liveId}
          badge={
            <>
              <Icon name="sync" size="0.95em" className="animate-spin" />
              <span data-testid="sync-syncing">{text}</span>
            </>
          }
          title={t("sync.onThisDevice")}
        >
          {list(true)}
        </StatusPopover>
      );
      break;
    case "pending":
      text = t("sync.pending", { count: state.pending });
      visible = (
        <StatusPopover
          testId="sync-queue"
          tone={stale || durability === "best-effort" ? "warning" : "info"}
          icon="sync"
          labelledBy={liveId}
          badge={<span data-testid="sync-pending">{text}</span>}
          title={t("sync.onThisDevice")}
        >
          {list(true)}
        </StatusPopover>
      );
      break;
    case "synced":
      text = t("sync.synced");
      visible = (
        <span aria-hidden>
          <Badge tone="positive" icon="check">
            <span data-testid="sync-synced">{text}</span>
          </Badge>
        </span>
      );
      break;
    case "online":
      // Nothing to look at, so nothing is drawn in a header every page
      // carries. A screen reader is still told, which is also how it hears
      // that the network came back after "offline".
      text = t("sync.online");
      visible = null;
      break;
  }

  return (
    <div className="flex items-center justify-end">
      <span
        id={liveId}
        role="status"
        aria-live="polite"
        className="sr-only"
        data-testid={visible === null ? "sync-online" : undefined}
      >
        {text}
      </span>
      {visible}
    </div>
  );
}

function BlockedExplanation({ blocked, pending }: { blocked: FlushBlock; pending: number }) {
  const t = useTranslations();

  switch (blocked) {
    case "NON_AUTHENTICATED":
      return (
        <div className="mt-2 flex flex-col items-start gap-3">
          <p className="text-ink-faint text-xs">{t("sync.signInToSend", { count: pending })}</p>
          <ButtonLink href="/sign-in" size="sm" variant="primary">
            {t("auth.signIn")}
          </ButtonLink>
        </div>
      );
    case "OTHER_ACCOUNT":
      return (
        <div className="mt-2 flex flex-col items-start gap-3">
          <p className="text-ink-faint text-xs">{t("sync.otherAccount")}</p>
          <Button size="sm" variant="primary" onClick={() => window.location.reload()}>
            {t("sync.retry")}
          </Button>
        </div>
      );
    case "NOT_AUTHORISED":
      return <p className="text-ink-faint mt-2 text-xs">{t("sync.notAuthorisedToSend")}</p>;
  }
}
