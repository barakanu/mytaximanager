import type { FormState } from "@/lib/form-action";

/**
 * The `clientMutationId` a form sends with its next submit, given the answer
 * to the last one.
 *
 * The id is what makes a retry harmless: a save whose answer the network
 * swallowed is sent again carrying the same id, and the server records it
 * once. So one is minted per entry and replaced only once the server has
 * accepted it — never after a refusal, a lost network or a session that
 * lapsed, each of which is answered by sending the same entry again, and
 * which a fresh id would turn into a second record.
 */
export function mutationIdAfter(answer: FormState, current: string, mint: () => string): string {
  return answer.ok === true ? mint() : current;
}
