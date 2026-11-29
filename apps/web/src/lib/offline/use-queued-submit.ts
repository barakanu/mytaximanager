"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { readMajorInput } from "@mtm/domain";
import { fleetTerms } from "@/lib/fleet-terms";
import type { QueuedOperationDraft } from "@mtm/domain/validation";
import { readConnectivity } from "./connectivity";
import type { MessageParams } from "@mtm/domain/sync";
import type { SubmitOutcome } from "@mtm/domain/offline/outcome";
import { submit } from "./queue";
import { savedNoticeKey } from "@mtm/domain/offline/queued-notice";

/**
 * A form that records through the on-device queue.
 *
 * Five forms used to carry the same thirty lines each — busy flag, message,
 * parameters, mutation id, refresh — and had drifted: one forgot to check the
 * amount was above zero, none withdrew its acknowledgement. The rules, once:
 *
 * - The mutation id is minted once per entry and replaced only when the device
 *   holds or the server has the entry, so pressing save again after a refusal
 *   is the same entry, never a second one.
 * - The form's own checks and the payload are one pure builder's
 *   (`features/ledger/payloads`): the form hands `send` what it `Prepared`,
 *   and a field the builder refused is marked the same way as one the server
 *   refused — one field-error map, whichever of the two said no.
 * - A refusal stays on screen beside what was typed until the next attempt —
 *   beside the field it is about, when the refusal names one.
 * - A refusal is brought into view: the first invalid field takes focus, or
 *   the alert does — the same manners `RecordForm` already keeps. On a phone
 *   the thumb rests on the submit; without this, a spinner that stopped looked
 *   like nothing happened.
 * - An acknowledgement withdraws itself, like `RecordForm`'s: one still showing
 *   an hour later no longer says anything about the last tap.
 * - "Saved on the device" says whether the entry is on its way or waiting for
 *   a network, read from the same source as the sync badge.
 * - The fields sit inside `LiveFields`: nothing is typed or pressed before
 *   the form is live, because a controlled field typed into the server's HTML
 *   goes back to what React rendered.
 * - Leaving the screen while a send is still inside the foreground wait aborts
 *   the form's listener without rewriting the outcome: a refusal already handed
 *   over (and taken out of the queue) stays a refusal; one that arrives after
 *   abort stays on the device for the badge.
 */

/** How long an acknowledgement stays up — the same as `RecordForm`'s. */
const ACKNOWLEDGEMENT_MS = 4000;

export interface QueuedNotice {
  readonly tone: "critical" | "positive";
  readonly key: string;
  readonly params?: MessageParams;
}

const NO_FIELD_ERRORS: Record<string, string> = {};

/**
 * What a queued form's own checks decide, before anything is kept: the fields
 * to refuse, each with its catalogue key, or the entry to send, built for the
 * mutation id the queue mints. Every form that records through the queue — a
 * new entry or a correction — reads its fields as typed and hands them to a
 * builder that answers this, so the form holds no rule of its own and a test
 * reads what it sends without rendering it.
 */
export type Prepared =
  | { readonly errors: Readonly<Record<string, string>> }
  | { readonly build: (clientMutationId: string) => QueuedOperationDraft };

/** How an entry was kept: taken by the server, or held on the device. */
type Kept = Extract<SubmitOutcome["status"], "accepted" | "queued">;

/**
 * Moves focus to the first invalid control in `form`, or to `alert` when none
 * is marked. Shared with forms that refuse locally before `send` so a greyed
 * submit is never the only answer.
 */
export function focusFormRefusal(root: ParentNode | null, alert: HTMLElement | null): void {
  const invalid = root?.querySelector<HTMLElement>('[aria-invalid="true"]');
  (invalid ?? alert)?.focus();
}

export function useQueuedSubmit({ successKey = "common.saved" }: { successKey?: string } = {}) {
  const router = useRouter();
  const [mutationId, setMutationId] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<QueuedNotice | null>(null);
  /**
   * The last refusal, per field, keyed as the payload names them (`amount`,
   * `date`, `description`, …) with a catalogue key each — the builder's or
   * the server's; empty when the last attempt was not refused or the refusal
   * named no field. A form binds them beside its inputs with `fieldMessage`.
   */
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>(NO_FIELD_ERRORS);
  const inFlight = useRef<AbortController | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const alertRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (notice?.tone !== "positive") return;
    const timer = setTimeout(() => setNotice(null), ACKNOWLEDGEMENT_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  // After a refusal paints `aria-invalid` / the alert, move focus there. The
  // token is the notice object itself (new on every refusal) plus the field
  // map, so a second refusal of the same key still re-focuses.
  useEffect(() => {
    if (notice?.tone !== "critical" && Object.keys(fieldErrors).length === 0) return;
    focusFormRefusal(formRef.current, alertRef.current);
  }, [notice, fieldErrors]);

  useEffect(() => {
    return () => {
      inFlight.current?.abort();
      inFlight.current = null;
    };
  }, []);

  const clearNotice = useCallback(() => {
    setNotice(null);
    setFieldErrors(NO_FIELD_ERRORS);
  }, []);

  /**
   * Records what the form prepared, with this entry's mutation id, or marks
   * the fields its builder refused (the effect above brings the first into
   * view). Answers how the entry was kept, or null when nothing was, so the
   * form clears its fields only once it is.
   */
  const send = useCallback(
    async (prepared: Prepared): Promise<Kept | null> => {
      if ("errors" in prepared) {
        setNotice(null);
        setFieldErrors(prepared.errors);
        return null;
      }
      setBusy(true);
      setNotice(null);
      setFieldErrors(NO_FIELD_ERRORS);
      const controller = new AbortController();
      inFlight.current?.abort();
      inFlight.current = controller;
      try {
        const outcome = await submit(prepared.build(mutationId), { signal: controller.signal });
        // Screen gone, or a newer send took over: do not paint, and do not look
        // like a successful queue to a form that clears its fields on anything
        // but a refusal. `submit` already kept a late refusal on the device
        // when abort won the wait.
        if (controller.signal.aborted) return null;
        if (outcome.status === "rejected") {
          setNotice({
            tone: "critical",
            key: outcome.messageKey,
            ...(outcome.params ? { params: outcome.params } : {}),
          });
          // A device-side schema refusal already names each field. A server
          // refusal that names one (`params.field`) marks that field the same
          // way, so a count that needs a reason still lights the reason input.
          setFieldErrors(
            outcome.fieldErrors ??
              fieldErrorFromParams(outcome.messageKey, outcome.params) ??
              NO_FIELD_ERRORS,
          );
          return null;
        }
        if (outcome.status === "cancelled") return null;
        setMutationId(crypto.randomUUID());
        // Read after the send, not at render: the send itself is what found out
        // whether the application answers, and it reported that first.
        setNotice({
          tone: "positive",
          key: outcome.status === "queued" ? savedNoticeKey(readConnectivity()) : successKey,
        });
        if (outcome.status === "accepted") router.refresh();
        return outcome.status;
      } catch {
        // The device's own database refused the write: nothing was kept, and
        // saying so is the only honest answer.
        setNotice({ tone: "critical", key: "errors.INTERNAL" });
        return null;
      } finally {
        // A newer send owns the busy flag; the aborted one must not clear it.
        if (inFlight.current === controller) {
          inFlight.current = null;
          setBusy(false);
        }
      }
    },
    [mutationId, successKey, router],
  );

  return { busy, notice, fieldErrors, send, clearNotice, formRef, alertRef };
}

/**
 * An amount typed in major units: minor units above zero, or the catalogue key
 * of why it is not.
 *
 * Every queued form refuses zero and nonsense before anything is kept; the
 * server would refuse them anyway, but only once the entry had waited on the
 * device for a connection. The key is the one `readMajorInput` chose, so a
 * fraction and a figure of zero are not both called "must be positive". Read
 * in the fleet's currency as the page was handed it (`fleetTerms`).
 */
export function positiveAmount(text: string): number | { readonly messageKey: string } {
  const reading = readMajorInput(text, fleetTerms().currency);
  if ("messageKey" in reading) return reading;
  if (reading.minorUnits <= 0) return { messageKey: "validation.amountPositive" };
  return reading.minorUnits;
}

/**
 * An amount that may be zero: a drawer counted empty, not a payment of nothing.
 * Same reading as `positiveAmount`, without the floor above zero.
 */
export function nonNegativeAmount(text: string): number | { readonly messageKey: string } {
  const reading = readMajorInput(text, fleetTerms().currency);
  if ("messageKey" in reading) return reading;
  if (reading.minorUnits < 0) return { messageKey: "validation.amountNonNegative" };
  return reading.minorUnits;
}

/** Blank is nothing: an optional text field left empty is sent as null. */
export function optionalText(text: string): string | null {
  const trimmed = text.trim();
  return trimmed === "" ? null : trimmed;
}

/** A server refusal that names one payload field, as the form's field-error map. */
function fieldErrorFromParams(
  messageKey: string,
  params?: MessageParams,
): Record<string, string> | null {
  const field = params?.field;
  if (typeof field !== "string" || field.length === 0) return null;
  return { [field]: messageKey };
}
