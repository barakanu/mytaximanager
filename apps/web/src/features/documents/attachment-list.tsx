"use client";

import { useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { Button, buttonClass } from "@/components/ui/button";
import { FormAlert } from "@/components/ui/form-alert";
import { Icon } from "@/components/ui/icon";
import { EmptyState } from "@/components/ui/page";

/**
 * The photographs already attached to a record.
 *
 * Opening one is a link, in a new tab, to a route that answers with a fresh
 * signed address: the bucket is private, and a link minted at page-render time
 * would keep working long after the page was closed. It is a real link and not
 * a button that fetches the address and then opens it, because iOS lets a page
 * open a new tab only inside the tap itself — after an `await`, the tap is
 * over and the tab is refused, silently, which on a phone read as "Ouvrir does
 * nothing". The one failure a link cannot report, no network at all, is
 * caught before it leaves and said in place; every other refusal is the
 * route's to answer, in the tab it opened.
 *
 * Withdrawing one takes two taps. The control sat one tap from a receipt's
 * disappearance, with no way back and no word when the server refused; now it
 * asks first, and a refusal is said beside the item rather than swallowed. It
 * is labelled with the word as well as the glyph: a bare bin icon in a row of
 * a phone's card list was the one control on the screen with no name.
 */

export interface AttachmentItem {
  readonly id: string;
  readonly fileName: string | null;
  readonly contentType: string;
  readonly sizeBytes: number;
}

type Failure = {
  readonly id: string;
  readonly key: "openFailed" | "removeFailed" | "keptWithRecord";
};

/** The refusal to show for a removal the server answered no to. */
async function removalRefusal(response: Response): Promise<Failure["key"]> {
  // A voided record, or one in a closed period, keeps its documents: that is
  // not a failure to retry, and saying "try again" would be wrong.
  const body: unknown = await response.json().catch(() => null);
  const messageKey =
    body && typeof body === "object" && "messageKey" in body ? body.messageKey : null;
  return messageKey === "attachment.keptWithRecord" ? "keptWithRecord" : "removeFailed";
}

export function AttachmentList({
  items,
  canRemove = false,
  onRemoved,
}: {
  items: readonly AttachmentItem[];
  canRemove?: boolean;
  onRemoved?: (id: string) => void;
}) {
  const t = useTranslations("attachment");
  const common = useTranslations("common");
  const format = useFormatter();
  const [busy, setBusy] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);

  if (items.length === 0) {
    return <EmptyState compact title={t("empty")} />;
  }

  const remove = async (id: string) => {
    setBusy(id);
    setFailure(null);
    try {
      const response = await fetch(`/api/attachments/${id}`, { method: "DELETE" });
      if (!response.ok) {
        setFailure({ id, key: await removalRefusal(response) });
        return;
      }
      setConfirming(null);
      onRemoved?.(id);
    } catch {
      setFailure({ id, key: "removeFailed" });
    } finally {
      setBusy(null);
    }
  };

  return (
    <ul className="flex flex-col gap-1">
      {items.map((item) => (
        <li key={item.id} className="rounded-control bg-fill flex flex-col gap-2 px-3 py-2 text-sm">
          <div className="flex items-center justify-between gap-3">
            <span className="text-ink-muted flex min-w-0 items-center gap-2">
              <Icon
                name={item.contentType === "application/pdf" ? "expenses" : "camera"}
                size="1.05em"
                className="text-ink-faint"
              />
              <span className="truncate">{item.fileName ?? item.contentType}</span>
              <span className="text-ink-faint shrink-0 text-xs tabular-nums">
                {/* Rendered by the reader's locale rather than by string
                    concatenation: a size is a number with a unit, and both differ
                    by language. */}
                {format.number(item.sizeBytes, {
                  notation: "compact",
                  style: "unit",
                  unit: "byte",
                  unitDisplay: "narrow",
                })}
              </span>
            </span>
            <span className="flex shrink-0 flex-wrap justify-end gap-1">
              <a
                href={`/api/attachments/${item.id}/open`}
                target="_blank"
                rel="noopener noreferrer"
                className={buttonClass({ variant: "ghost", size: "sm" })}
                data-testid="attachment-open"
                onClick={(event) => {
                  if (navigator.onLine) return;
                  // A new tab with the browser's own "no connection" page
                  // tells the reader nothing about which tap failed.
                  event.preventDefault();
                  setFailure({ id: item.id, key: "openFailed" });
                }}
              >
                <Icon name="open" size="1.15em" />
                {t("openFile")}
              </a>
              {canRemove && confirming !== item.id ? (
                <Button
                  variant="ghost"
                  size="sm"
                  icon="trash"
                  disabled={busy === item.id}
                  data-testid="attachment-remove"
                  onClick={() => {
                    setFailure(null);
                    setConfirming(item.id);
                  }}
                >
                  {t("remove")}
                </Button>
              ) : null}
            </span>
          </div>

          {confirming === item.id ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-ink-muted">{t("removeConfirm")}</span>
              <Button
                variant="danger"
                size="sm"
                icon="trash"
                busy={busy === item.id}
                data-testid="attachment-remove-confirm"
                onClick={() => void remove(item.id)}
              >
                {common("confirm")}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={busy === item.id}
                data-testid="attachment-remove-cancel"
                onClick={() => setConfirming(null)}
              >
                {common("cancel")}
              </Button>
            </div>
          ) : null}

          {failure?.id === item.id ? (
            <FormAlert className="text-xs">{t(failure.key)}</FormAlert>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
