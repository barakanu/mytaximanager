import type { ReactNode } from "react";
import type { Route } from "next";
import { Card, CardBody } from "@/components/ui/card";
import { Page, PageHeader } from "@/components/ui/page";

/**
 * A page whose whole purpose is one form: adding a motorcycle, recording a
 * debt, opening an account.
 *
 * The forms used to sit folded above the lists they add to, in a card holding
 * nothing but a summary line. A page of their own gives them a title, a way
 * back, room for every field, and an address a manager can be sent to — and
 * takes the furniture off the list.
 *
 * `aside` is read above the form: what is already on the device, a notice.
 * `after` is read under it: the last few records the form adds to, each
 * opening its page — so a cost just saved is one tap from its receipt, and
 * the list the form belongs to is not the only trace of what was typed.
 */
export function FormPage({
  title,
  description,
  back,
  children,
  aside,
  after,
}: {
  title: ReactNode;
  description?: ReactNode;
  /** The list this form adds to: where the way back leads, and its name. */
  back: { readonly href: Route; readonly screen: string };
  children: ReactNode;
  /** Anything read beside the form: what is already on the device, a notice. */
  aside?: ReactNode;
  /** Anything read under the form: the records it just added to. */
  after?: ReactNode;
}) {
  return (
    <Page width="narrow">
      <PageHeader title={title} description={description} back={back} />
      {aside}
      <Card>
        <CardBody>{children}</CardBody>
      </Card>
      {after}
    </Page>
  );
}
