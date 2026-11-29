import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import {
  FleetStatus,
  PaymentMethod,
  PaymentStatus,
  type Role,
  formatMoney,
  priceFor,
} from "@mtm/domain";
import { enumLabel } from "@mtm/platform/i18n";
import { type PlatformFleetDetail, platformFleet, systemReasonOf } from "@mtm/services";
import { requirePlatformOperator } from "@/lib/session";
import { Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Disclosure } from "@/components/ui/disclosure";
import { Page, PageHeader } from "@/components/ui/page";
import { Fact, FactList } from "@/components/ui/stat";
import { RecordList } from "@/components/ui/record-row";
import { TextLink } from "@/components/ui/text-link";
import { joinParts } from "@/components/domain/row-parts";
import { adminAccountHref, adminReceiptHref } from "@/lib/routes";
import { PaymentStatusBadge, hasReceipt } from "@/features/billing/payment-status";
import { FleetStateBadge } from "@/features/platform/fleet-state";
import {
  ConfirmPaymentForm,
  ExtendTrialForm,
  RecordPaymentForm,
  RefusePaymentForm,
  SuspensionForm,
} from "@/features/platform/payment-forms";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const operator = await requirePlatformOperator();
  const fleet = await load(operator.id, (await params).id);
  return { title: fleet.name };
}

async function load(operatorId: string, id: string): Promise<PlatformFleetDetail> {
  try {
    return await platformFleet(operatorId, id);
  } catch {
    notFound();
  }
}

function whatsappHref(phone: string): string {
  return `https://wa.me/${phone.replace(/[^\d]/g, "")}`;
}

/**
 * One fleet as the operator follows it: who runs it and how to reach them,
 * its size and the plan it calls for, where its writing stands, and every
 * payment — with the forms that decide them.
 */
export default async function AdminFleetPage({ params }: { params: Promise<{ id: string }> }) {
  const operator = await requirePlatformOperator();
  const { id } = await params;
  const fleet = await load(operator.id, id);
  const t = await getTranslations();
  const format = await getFormatter();
  const locale = await getLocale();
  const currencyCode = fleet.currencyCode === "XAF" ? "XAF" : "XOF";
  const money = (amount: number) =>
    formatMoney(amount, { code: currencyCode, minorUnitExponent: 0 }, locale);
  const today = new Date().toISOString().slice(0, 10);
  const declared = fleet.payments.filter((payment) => payment.status === PaymentStatus.DECLARED);

  return (
    <Page width="medium">
      <PageHeader
        back={{ href: "/admin/fleets", screen: t("admin.fleetsTitle") }}
        eyebrow={fleet.reference}
        title={fleet.name}
        actions={
          <FleetStateBadge
            status={fleet.status}
            mayWrite={fleet.mayWrite}
            daysLeft={fleet.daysLeft}
          />
        }
      />

      <Card>
        <CardHeader title={t("admin.fleetFacts")} />
        <CardBody>
          <FactList>
            <Fact
              label={t("admin.openedOn")}
              value={format.dateTime(fleet.createdAt, "instantLong")}
            />
            {fleet.status === FleetStatus.TRIAL && fleet.trialEndsAt ? (
              <Fact
                label={t("admin.trialEnds")}
                value={format.dateTime(fleet.trialEndsAt, "instantLong")}
              />
            ) : null}
            {fleet.paidThroughOn ? (
              <Fact
                label={t("admin.paidThrough")}
                value={format.dateTime(fleet.paidThroughOn, "dayLong")}
              />
            ) : null}
            <Fact
              label={t("admin.size")}
              value={joinParts(t("common.separator"), [
                t("admin.motorcycles", { count: fleet.motorcyclesInService }),
                t("admin.drivers", { count: fleet.drivers }),
              ])}
            />
            <Fact
              label={t("billing.plan")}
              value={joinParts(t("common.separator"), [
                enumLabel(t, "subscriptionPlan", fleet.plan.plan),
                t("billing.perMonth", { amount: money(fleet.plan.monthly) }),
              ])}
            />
            <Fact
              label={t("admin.lastActivity")}
              value={
                fleet.lastEntryAt
                  ? format.dateTime(fleet.lastEntryAt, "instantLong")
                  : t("admin.noEntryYet")
              }
            />
            <Fact
              label={t("admin.books")}
              value={joinParts(t("common.separator"), [fleet.currencyCode, fleet.timeZone])}
            />
            <Fact
              label={t("admin.termsAccepted")}
              value={
                fleet.termsAcceptedAt
                  ? format.dateTime(fleet.termsAcceptedAt, "instantLong")
                  : t("admin.termsNotRecorded")
              }
            />
            {fleet.contactPhone ? (
              <Fact
                label={t("admin.contactPhone")}
                value={
                  <>
                    <span className="flex flex-wrap gap-x-4">
                      <a className="underline" href={`tel:${fleet.contactPhone}`}>
                        {fleet.contactPhone}
                      </a>
                      <a className="underline" href={whatsappHref(fleet.contactPhone)}>
                        {t("admin.whatsapp")}
                      </a>
                    </span>
                  </>
                }
              />
            ) : null}
          </FactList>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title={t("admin.members")} />
        <CardBody>
          <ul className="flex flex-col gap-3">
            {fleet.members.map((member) => (
              <li key={member.userId} className="flex flex-col gap-1">
                <TextLink
                  href={adminAccountHref(member.userId)}
                  tone={member.isActive ? "plain" : "quiet"}
                  className={member.isActive ? undefined : "text-ink-faint line-through"}
                >
                  {joinParts(t("common.separator"), [
                    member.name,
                    enumLabel(t, "role", member.role as Role),
                  ])}
                </TextLink>
                <span className="text-ink-muted flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                  {member.email ? (
                    <a className="underline" href={`mailto:${member.email}`}>
                      {member.email}
                    </a>
                  ) : (
                    member.username
                  )}
                  {member.hasPasskey ? (
                    <Badge tone="positive" icon="check" testId="member-passkey" data-status="on">
                      {t("admin.passkeyHeld")}
                    </Badge>
                  ) : null}
                  {member.hasTotp ? (
                    <Badge tone="positive" icon="check" testId="member-totp" data-status="on">
                      {t("admin.totpHeld")}
                    </Badge>
                  ) : null}
                  {!member.hasPasskey && !member.hasTotp ? (
                    <Badge tone="neutral" testId="member-mfa" data-status="off">
                      {t("admin.mfaMissing")}
                    </Badge>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        </CardBody>
      </Card>

      {declared.length > 0 ? (
        <section className="flex flex-col gap-4">
          <h2 className="text-lg font-semibold">{t("admin.declaredTitle")}</h2>
          {declared.map((payment) => (
            <Card key={payment.id} data-testid={`declared-${payment.id}`}>
              <CardHeader
                title={money(payment.amount)}
                description={joinParts(t("common.separator"), [
                  enumLabel(t, "paymentMethod", payment.method),
                  t("billing.monthsOption", { months: payment.months }),
                  format.dateTime(payment.paidOn, "dayLong"),
                  payment.payerReference
                    ? t("admin.payerSays", { reference: payment.payerReference })
                    : null,
                ])}
                action={<PaymentStatusBadge status={payment.status} />}
              />
              <CardBody className="flex flex-col gap-6">
                <ConfirmPaymentForm
                  fleetId={fleet.id}
                  paymentId={payment.id}
                  currencyCode={currencyCode}
                  defaults={{
                    amount: payment.amount,
                    months: payment.months,
                    plan: payment.plan,
                    method: payment.method,
                    paidOn: payment.paidOn.toISOString().slice(0, 10),
                    today,
                  }}
                />
                <Disclosure summary={t("admin.rejectPayment")}>
                  <RefusePaymentForm fleetId={fleet.id} paymentId={payment.id} kind="reject" />
                </Disclosure>
              </CardBody>
            </Card>
          ))}
        </section>
      ) : null}

      <Card>
        <CardHeader title={t("admin.recordTitle")} description={t("admin.recordLead")} />
        <CardBody>
          <RecordPaymentForm
            fleetId={fleet.id}
            currencyCode={currencyCode}
            defaults={{
              amount: priceFor(fleet.plan.plan, 1),
              months: 1,
              plan: fleet.plan.plan,
              method: PaymentMethod.MOBILE_MONEY,
              paidOn: today,
              today,
            }}
          />
        </CardBody>
      </Card>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">{t("admin.paymentsTitle")}</h2>
        {fleet.payments.length === 0 ? (
          <p className="text-ink-muted text-sm">{t("admin.paymentsEmpty")}</p>
        ) : (
          <RecordList label={t("admin.paymentsTitle")} testId="fleet-payments">
            {fleet.payments.map((payment) => (
              <li key={payment.id} className="flex flex-col gap-2 px-4 py-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="text-base font-medium tabular-nums">
                    {money(payment.amount)}
                  </span>
                  <PaymentStatusBadge
                    status={payment.status}
                    withdrawn={systemReasonOf(payment.note) === "paymentWithdrawn"}
                  />
                </div>
                <p className="text-ink-muted text-sm">
                  {joinParts(t("common.separator"), [
                    enumLabel(t, "paymentMethod", payment.method),
                    t("billing.monthsOption", { months: payment.months }),
                    payment.coversFrom && payment.coversThrough
                      ? t("billing.covers", {
                          from: format.dateTime(payment.coversFrom, "dayLong"),
                          through: format.dateTime(payment.coversThrough, "dayLong"),
                        })
                      : format.dateTime(payment.paidOn, "dayLong"),
                    payment.receiptNumber,
                    payment.creditNoteNumber,
                  ])}
                </p>
                {payment.note && systemReasonOf(payment.note) === "paymentWithdrawn" ? (
                  <p className="text-ink-muted text-sm">
                    {t("history.systemReason.paymentWithdrawn")}
                  </p>
                ) : payment.note ? (
                  <p className="text-ink-muted text-sm">{payment.note}</p>
                ) : null}
                {hasReceipt(payment.status) ? (
                  <TextLink
                    href={adminReceiptHref(fleet.id, payment.id)}
                    standalone
                    className="text-sm"
                  >
                    {t("billing.openReceipt")}
                  </TextLink>
                ) : null}
                {payment.status === PaymentStatus.CONFIRMED ? (
                  <Disclosure summary={t("admin.voidPayment")}>
                    <RefusePaymentForm fleetId={fleet.id} paymentId={payment.id} kind="void" />
                  </Disclosure>
                ) : null}
              </li>
            ))}
          </RecordList>
        )}
      </section>

      <Card>
        <CardHeader title={t("admin.accessTitle")} description={t("admin.accessLead")} />
        <CardBody className="flex flex-col gap-6">
          {fleet.status === FleetStatus.TRIAL ? <ExtendTrialForm fleetId={fleet.id} /> : null}
          <SuspensionForm fleetId={fleet.id} suspended={fleet.status === FleetStatus.SUSPENDED} />
        </CardBody>
      </Card>
    </Page>
  );
}
