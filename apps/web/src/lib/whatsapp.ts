/**
 * Opens WhatsApp with a message ready to send.
 *
 * No phone number: the manager picks the chat. Used for the day's report, an
 * invitation link, and how to pay the subscription — the same gesture that
 * used to be copy → paste into WhatsApp.
 */
export function whatsappShareHref(text: string): string {
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

/** Digits only from a phone number as typed. */
export function whatsappDigits(phone: string): string {
  return phone.replace(/[^\d]/g, "");
}

/**
 * Opens a WhatsApp chat with this number, optionally with a message ready —
 * the evening nudge a manager used to type by hand to a driver who still owes.
 */
export function whatsappChatHref(phone: string, text?: string): string {
  const digits = whatsappDigits(phone);
  const base = `https://wa.me/${digits}`;
  return text ? `${base}?text=${encodeURIComponent(text)}` : base;
}
