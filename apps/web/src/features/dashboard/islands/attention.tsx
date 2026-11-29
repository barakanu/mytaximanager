import type { ReactNode } from "react";
import type { Route } from "next";
import { getTranslations } from "next-intl/server";
import {
  daysToRecord,
  driverPaperAlerts,
  fleetPaperAlerts,
  outstandingDebtsByType,
  taskCounts,
} from "@mtm/services";
import { Icon } from "@/components/ui/icon";
import { SectionHeader } from "@/components/ui/page";
import { RecordList, RecordRow } from "@/components/ui/record-row";
import { cn } from "@/lib/cn";
import { dayHref } from "@/lib/routes";
import { driverAlertHeadline } from "@/features/drivers/driver-paper-alerts";
import { motorcycleAlertHeadline } from "@/features/fleet/papers/paper-alerts";
import type { DashboardWindow } from "../load-summary";

/**
 * What wants someone's attention, one line each, each line the way to it.
 *
 * Papers that cannot wait, days nobody recorded, tasks past their date, debts
 * past theirs. They were four blocks of four shapes on this screen — a red
 * banner open over the names, a tile counting late tasks, a row of day
 * chips, a badge inside the debts' card — each already said in full on the
 * screen it leads to. Here each is a sentence and a link; the detail, and
 * the answer, are where the link goes. A screen with nothing to watch says
 * so in one line.
 */
export async function DashboardAttention({ view }: { view: DashboardWindow }) {
  const [t, motorcycles, drivers, days, tasks, debts] = await Promise.all([
    getTranslations(),
    fleetPaperAlerts(view.today),
    driverPaperAlerts(view.today),
    daysToRecord(view.period.from, view.period.to),
    taskCounts(view.today),
    outstandingDebtsByType(view.today),
  ]);
  const [motorcycleLine, driverLine] = await Promise.all([
    motorcycles.length > 0 ? motorcycleAlertHeadline(motorcycles) : null,
    drivers.length > 0 ? driverAlertHeadline(drivers) : null,
  ]);
  const lateDebts = debts.suppliers.lateCount + debts.advances.lateCount + debts.arrears.lateCount;
  const missing = days.reduce((sum, day) => sum + day.missing, 0);
  const oldest = days[0]?.day;

  const lines: { key: string; href: Route; text: string; critical: boolean }[] = [];
  if (motorcycleLine)
    lines.push({
      key: "papers",
      href: "/fleet",
      text: motorcycleLine.text,
      critical: motorcycleLine.critical,
    });
  if (driverLine)
    lines.push({
      key: "licences",
      href: "/drivers",
      text: driverLine.text,
      critical: driverLine.critical,
    });
  if (oldest)
    lines.push({
      key: "days",
      href: dayHref(oldest),
      text: t("dashboard.attentionDays", { count: missing }),
      critical: false,
    });
  if (tasks.overdue > 0)
    lines.push({
      key: "tasks",
      href: "/tasks",
      text: t("dashboard.attentionTasks", { count: tasks.overdue }),
      critical: true,
    });
  if (lateDebts > 0)
    lines.push({
      key: "debts",
      href: "/debts",
      text: t("dashboard.attentionDebts", { count: lateDebts }),
      critical: true,
    });

  return (
    <section className="flex flex-col gap-3" data-testid="dashboard-attention">
      <SectionHeader title={t("dashboard.attention")} />
      {lines.length === 0 ? (
        <p className="text-positive flex items-center gap-2 text-sm font-medium">
          <Icon name="check" size="1.1em" />
          {t("dashboard.attentionNone")}
        </p>
      ) : (
        <RecordList label={t("dashboard.attention")}>
          {lines.map((line) => (
            <RecordRow
              key={line.key}
              testId={`attention-${line.key}`}
              href={line.href}
              leading={<Mark critical={line.critical} />}
              title={line.text}
            />
          ))}
        </RecordList>
      )}
    </section>
  );
}

function Mark({ critical }: { critical: boolean }): ReactNode {
  return (
    <span
      className={cn(
        "inline-flex size-8 items-center justify-center rounded-full",
        critical ? "bg-critical-soft text-critical" : "bg-warning-soft text-warning",
      )}
    >
      <Icon name="alert" size="1.05rem" />
    </span>
  );
}
