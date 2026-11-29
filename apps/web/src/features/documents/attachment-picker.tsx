"use client";

import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FormAlert } from "@/components/ui/form-alert";
import { translateMessage } from "@/lib/messages";
import { type AttachmentOutcome, attach } from "@/lib/offline/attachments";
import { compressImageForUpload } from "@/lib/offline/compress-image";
import { usePendingPhotos } from "@/lib/offline/use-pending-photos";
import type { BusinessDay } from "@mtm/domain";

/**
 * Attaching a photograph or a document to a record.
 *
 * Two ways in, side by side. "Take a photo" opens the camera directly, because
 * the common case is standing at the garage counter with the invoice in hand.
 * "Choose a file" opens the gallery and the file manager: a mobile-money
 * screenshot or a supplier's PDF is the other common case, and a single input
 * carrying `capture` sent Android straight to the camera with no way to reach
 * either.
 *
 * Every photograph is kept on the device before it is sent (`attach`), so one
 * taken with no signal, or on a connection too slow to finish before the phone
 * is locked, goes up later; the control says so plainly, because a picture that
 * silently vanished would cost more trust than the feature is worth. That
 * sentence is shown once, where the control is — not once per row of a
 * sixty-row table, which is what it was doing before.
 */

const IMAGES = "image/jpeg,image/png,image/webp,image/heic";
/** What the server accepts. The camera only ever produces the images. */
const ACCEPTED = `${IMAGES},application/pdf`;

type Status =
  | { state: "idle" }
  | { state: "working" }
  | { state: "uploaded" }
  /** Kept on the device, as `id` there. */
  | { state: "queued"; id: string | null }
  | { state: "rejected"; messageKey: string; params?: Record<string, string | number> };

export function AttachmentPicker({
  subject,
  day,
  onAttached,
}: {
  /** Exactly one entry, naming the record this documents. */
  subject: Record<string, string>;
  day: BusinessDay;
  onAttached?: () => void;
}) {
  const t = useTranslations("attachment");
  const translate = useTranslations();
  const locale = useLocale();
  const camera = useRef<HTMLInputElement>(null);
  const chooser = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<Status>({ state: "idle" });
  // "Kept on the device" only while it is: once it has gone up, or been
  // refused, the record's list says so and the badge would be out of date.
  const photos = usePendingPhotos();
  // Aborted when the picker unmounts: a refusal arriving after it is gone
  // stays on the device, shown by the badge, instead of being dropped.
  const leaving = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    leaving.current = controller;
    return () => controller.abort();
  }, []);

  const attachChosenFile = async (file: File | undefined) => {
    if (!file) return;
    setStatus({ state: "working" });

    let outcome: AttachmentOutcome;
    try {
      // Shrunk before it is kept: the device holds the bytes until the server
      // has them, and a weak uplink carries them.
      const compressed = await compressImageForUpload(file);
      outcome = await attach(
        {
          blob: compressed.blob,
          contentType: compressed.contentType,
          fileName: compressed.fileName,
          subject,
          day,
        },
        { signal: leaving.current?.signal },
      );
    } catch {
      // IndexedDB unavailable or closed: nothing was kept, and the picker must
      // not be left spinning as if something were on its way.
      outcome = { status: "rejected", messageKey: "errors.INTERNAL" };
    }

    if (outcome.status === "rejected") {
      setStatus({
        state: "rejected",
        messageKey: outcome.messageKey,
        ...(outcome.params ? { params: outcome.params } : {}),
      });
      return;
    }

    setStatus(
      outcome.status === "uploaded"
        ? { state: "uploaded" }
        : { state: "queued", id: outcome.id ?? null },
    );
    if (outcome.status === "uploaded") onAttached?.();
    for (const input of [camera.current, chooser.current]) {
      if (input) input.value = "";
    }
  };

  const working = status.state === "working";

  return (
    <div className="flex flex-col gap-2">
      {/* Out of the tab order and the accessibility tree: each is reached
          through the labelled button that opens it. */}
      <input
        ref={camera}
        type="file"
        accept={IMAGES}
        capture="environment"
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        data-testid="attachment-camera"
        onChange={(event) => void attachChosenFile(event.target.files?.[0])}
      />
      <input
        ref={chooser}
        type="file"
        accept={ACCEPTED}
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        data-testid="attachment-file"
        onChange={(event) => void attachChosenFile(event.target.files?.[0])}
      />

      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="secondary"
          icon="camera"
          busy={working}
          onClick={() => camera.current?.click()}
          data-testid="attachment-take-photo"
        >
          {working ? t("uploading") : t("takePhoto")}
        </Button>
        <Button
          variant="secondary"
          icon="file"
          disabled={working}
          onClick={() => chooser.current?.click()}
          data-testid="attachment-choose-file"
        >
          {t("chooseFile")}
        </Button>

        {status.state === "uploaded" ? (
          <Badge tone="positive" icon="check">
            {t("uploaded")}
          </Badge>
        ) : null}
        {status.state === "queued" &&
        photos.some((photo) => photo.id === status.id && !photo.refused) ? (
          <Badge tone="info" icon="sync">
            <span data-testid="attachment-kept">{t("keptOnDevice")}</span>
          </Badge>
        ) : null}
      </div>

      {status.state === "rejected" ? (
        <FormAlert className="text-xs">
          {translateMessage(translate, status.messageKey, status.params, locale)}
        </FormAlert>
      ) : (
        <p className="text-ink-faint text-xs">{t("addHelp")}</p>
      )}
    </div>
  );
}
