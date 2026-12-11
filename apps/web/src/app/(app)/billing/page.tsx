import type { Metadata } from "next";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { FleetStatus, formatMoney, isFleetManager } from "@mtm/domain";
import { enumLabel } from "@mtm/platform/i18n";
import { type SubscriptionView, subscriptionView, systemReasonOf } from "@mtm/services";
import { requireUser } from "@/lib/session";
import { paymentChannels, supportContact } from "@/lib/platform-contact";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { CopyText } from "@/components/ui/copy-text";
import { whatsappShareHref } from "@/lib/whatsapp";
import { Notice, Page, PageHeader } from "@/components/ui/page";
import { RecordList } from "@/components/ui/record-row";
import { TextLink } from "@/components/ui/text-link";
import { joinParts } from "@/components/domain/row-parts";
import { hrefWith, receiptHref, withHash } from "@/lib/routes";
import { ActionForm, PendingSubmit } from "@/components/ui/action-form";
import { withdrawSubscriptionPayment } from "@/app/actions/billing";
import { DeclarePaymentForm } from "@/features/billing/declare-payment-form";
import { PaymentStatusBadge, hasReceipt } from "@/features/billing/payment-status";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("billing");
  return { title: t("title") };
}

type Translate = Awaited<ReturnType<typeof getTranslations<"billing">>>;
type Format = Awaited<ReturnType<typeof getFormatter>>;

/** Where writing stands, in one sentence the manager acts on. */
function standing(view: SubscriptionView, t: Translate, format: Format) {
  if (view.status === FleetStatus.SUSPENDED) {
    return { tone: "critical" as const, text: t("standingSuspended") };
  }
  if (view.pendingDeclaration) {
    return { tone: "info" as const, text: t("pendingBanner") };
  }
  if (!view.mayWrite) {
    return {
      tone: "critical" as const,
      text: view.status === FleetStatus.TRIAL ? t("standingTrialOver") : t("standingLapsed"),
    };
  }
  if (view.status === FleetStatus.TRIAL && view.trialEndsAt) {
    return {
      tone: (view.daysLeft ?? 99) <= 7 ? ("warning" as const) : ("info" as const),
      text: t("standingTrial", {
        days: view.daysLeft ?? 0,
        date: format.dateTime(view.trialEndsAt, "instantLong"),
      }),
    };
  }
  if (view.paidThroughOn) {
    return {
      tone: (view.daysLeft ?? 99) <= 7 ? ("warning" as const) : ("positive" as const),
      text: t("standingPaid", { date: format.dateTime(view.paidThroughOn, "dayLong") }),
    };
  }
  return { tone: "positive" as const, text: t("standingOpen") };
}

/**
 * The fleet's subscription: where writing stands, the plan its size calls
 * for and what each duration costs, how to pay and the reference to quote,
 * "we paid", and every payment with its receipt.
 */
export default async function BillingPage() {
  const user = await requireUser();
  const t = await getTranslations("billing");
  const all = await getTranslations();
  const format = await getFormatter();
  const locale = await getLocale();
  const view = await subscriptionView(user);
  const [channels, support] = await Promise.all([paymentChannels(), supportContact()]);
  const money = (amount: number) => formatMoney(amount, view.currency, locale);
  const state = standing(view, t, format);
  const manager = isFleetManager(user.role);
  const hasChannel = channels.mobileMoney.length > 0 || channels.iban !== null;
  const payDetails = [
    ...channels.mobileMoney,
    channels.iban
      ? joinParts(all("common.separator"), [channels.accountName, channels.iban].filter(Boolean))
      : null,
    channels.instructions,
  ]
    .filter(Boolean)
    .join("\n");
  const whatsappPayHref = hasChannel
    ? whatsappShareHref(
        t("whatsappPayText", {
          fleet: view.name,
          reference: view.reference,
          details: payDetails,
        }),
      )
    : null;

  return (
    <Page width="narrow">
      <PageHeader
        back={{ href: "/settings", screen: all("settings.title") }}
        title={t("title")}
        description={t("lead")}
      />

      <Notice tone={state.tone}>{state.text}</Notice>

      <Card data-testid="plan">
        <CardHeader
          title={t("planHeading", { plan: enumLabel(all, "subscriptionPlan", view.plan.plan) })}
          description={t("planWhy", { count: view.motorcyclesInService })}
        />
        <CardBody>
          <RecordList
            label={t("planHeading", { plan: enumLabel(all, "subscriptionPlan", view.plan.plan) })}
          >
            {view.prices.map(({ months, amount }) => (
              <li key={months} className="flex items-baseline justify-between gap-4 px-4 py-3">
                <span className="text-ink">
                  {months === 12 ? t("yearOption") : t("monthsOption", { months })}
                </span>
                <span className="text-ink font-semibold tabular-nums">{money(amount)}</span>
              </li>
            ))}
          </RecordList>
          <p className="text-ink-muted mt-3 text-sm">{t("allIncluded")}</p>
        </CardBody>
      </Card>

      <Card data-testid="how-to-pay">
        <CardHeader title={t("howTitle")} description={t("howLead")} />
        <CardBody className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <p className="text-ink-muted text-sm">{t("referenceLabel")}</p>
            <div className="flex flex-wrap items-center gap-3">
              <span
                className="text-ink text-xl font-semibold tracking-wide"
                data-testid="fleet-reference"
              >
                {view.reference}
              </span>
              <CopyText
                text={view.reference}
                label={t("copyReference")}
                copiedLabel={all("common.copied")}
                failedLabel={all("common.copyFailed")}
                selectAndCopyLabel={all("common.selectAndCopy")}
                compact
              />
              {whatsappPayHref ? (
                <a
                  className="text-ink inline-flex min-h-11 items-center underline"
                  href={whatsappPayHref}
                  target="_blank"
                  rel="noreferrer"
                  data-testid="share-pay-whatsapp"
                >
                  {t("shareWhatsapp")}
                </a>
              ) : null}
            </div>
          </div>
          {channels.mobileMoney.length > 0 ? (
            <div className="flex flex-col gap-1">
              <p className="text-ink font-medium">{t("mobileMoney")}</p>
              {channels.mobileMoney.map((line) => (
                <p key={line} className="text-ink-muted">
                  {line}
                </p>
              ))}
            </div>
          ) : null}
          {channels.iban ? (
            <div className="flex flex-col gap-1">
              <p className="text-ink font-medium">{t("bankTransfer")}</p>
              {channels.accountName ? (
                <p className="text-ink-muted">{channels.accountName}</p>
              ) : null}
              <p className="text-ink-muted tabular-nums">{channels.iban}</p>
            </div>
          ) : null}
          {channels.instructions ? (
            <p className="text-ink-muted whitespace-pre-wrap">{channels.instructions}</p>
          ) : null}
          {!hasChannel ? (
            <p className="text-ink-muted">
              {/* With no channel and no address published, the note the help
                  page sends is the one way left to ask: said, and linked. */}
              {support.email
                ? t("askHowToPay", { contact: support.email })
                : t.rich("askHowToPayNoContact", {
                    help: (chunks) => <TextLink href="/help">{chunks}</TextLink>,
                  })}
            </p>
          ) : null}
        </CardBody>
      </Card>

      {manager ? (
        <Card>
          <CardHeader title={t("declareTitle")} description={t("declareLead")} />
          <CardBody className="flex flex-col gap-4">
            {view.lastRenewal && view.billingAddress ? (
              <Notice tone="info" testId="renew-as-last">
                <span className="flex flex-col gap-1">
                  <span className="font-medium">
                    {t("renewAsLast", { months: view.lastRenewal.months })}
                  </span>
                  <span className="text-sm">{t("renewAsLastLead")}</span>
                  <TextLink href={withHash("/billing", "declare")} standalone>
                    {t("renewNow")}
                  </TextLink>
                </span>
              </Notice>
            ) : null}
            {view.billingAddress ? (
              <DeclarePaymentForm
                prices={view.prices}
                plan={view.plan.plan}
                currencyCode={view.currency.code}
                today={new Date().toISOString().slice(0, 10)}
                renewal={view.lastRenewal}
              />
            ) : (
              <div className="flex flex-col gap-3" data-testid="need-billing-address">
                <Notice tone="warning">{t("needBillingAddress")}</Notice>
                <TextLink href={hrefWith("/settings/fleet", { from: "billing" })} standalone>
                  {t("needBillingAddressAction")}
                </TextLink>
              </div>
            )}
          </CardBody>
        </Card>
      ) : null}

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">{t("historyTitle")}</h2>
        {view.payments.length === 0 ? (
          <p className="text-ink-muted text-sm">{t("historyEmpty")}</p>
        ) : (
          <RecordList label={t("historyTitle")} testId="payments">
            {view.payments.map((payment) => (
              <li
                key={payment.id}
                className="flex flex-col gap-1 px-4 py-3"
                data-testid={`payment-${payment.status}`}
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="text-base font-medium tabular-nums">
                    {formatMoney(
                      payment.amount,
                      { code: payment.currencyCode, minorUnitExponent: 0 },
                      locale,
                    )}
                  </span>
                  <PaymentStatusBadge
                    status={payment.status}
                    withdrawn={systemReasonOf(payment.note) === "paymentWithdrawn"}
                  />
                </div>
                <p className="text-ink-muted text-sm">
                  {joinParts(all("common.separator"), [
                    enumLabel(all, "paymentMethod", payment.method),
                    t("monthsOption", { months: payment.months }),
                    payment.coversFrom && payment.coversThrough
                      ? t("covers", {
                          from: format.dateTime(payment.coversFrom, "dayLong"),
                          through: format.dateTime(payment.coversThrough, "dayLong"),
                        })
                      : format.dateTime(payment.paidOn, "dayLong"),
                  ])}
                </p>
                {payment.status === "DECLARED" ? (
                  <p className="text-ink-muted text-sm">
                    {support.email
                      ? t("declaredWaitingContact", { contact: support.email })
                      : t("declaredWaiting")}
                  </p>
                ) : null}
                {payment.note &&
                payment.status === "REJECTED" &&
                systemReasonOf(payment.note) !== "paymentWithdrawn" ? (
                  <p className="text-ink-muted text-sm">
                    {t("rejectedBecause", { note: payment.note })}
                  </p>
                ) : null}
                {hasReceipt(payment.status) ? (
                  <TextLink href={receiptHref(payment.id)} standalone className="text-sm">
                    {t("openReceipt")}
                  </TextLink>
                ) : null}
                {manager && payment.status === "DECLARED" ? (
                  <ActionForm action={withdrawSubscriptionPayment} className="pt-1">
                    <input type="hidden" name="id" value={payment.id} />
                    <PendingSubmit variant="ghost" size="sm" data-testid="withdraw-declaration">
                      {t("withdrawDeclaration")}
                    </PendingSubmit>
                  </ActionForm>
                ) : null}
              </li>
            ))}
          </RecordList>
        )}
      </section>
    </Page>
  );
}
