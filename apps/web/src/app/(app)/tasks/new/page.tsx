import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { currentBusinessDay, selectableDrivers, selectableMotorcycles } from "@mtm/services";
import { requireManagerPage } from "@/lib/session";
import { idParam } from "@/lib/search-params";
import { FormPage } from "@/components/layout/form-page";
import { TaskForm } from "@/features/tasks/task-form";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("task");
  return { title: t("newTitle") };
}

/**
 * Putting a task on the list.
 *
 * Opened from the list, or from a motorcycle's or a driver's page with that
 * record already chosen (`?motorcycle=`, `?driver=`): the manager standing in
 * front of moto 3 should not have to find it in a menu. A partner is sent back
 * to the list they may read.
 */
export default async function NewTaskPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireManagerPage("/tasks");
  const params = await searchParams;
  // The fleet's today bounds nothing on this form — a due date is a plan —
  // but the date field is told it all the same, so the one control cannot be
  // drawn without knowing what day it is.
  const today = await currentBusinessDay();
  const [t, motorcycles, drivers] = await Promise.all([
    getTranslations(),
    selectableMotorcycles(today),
    selectableDrivers(),
  ]);
  // Only a record still on offer pre-fills the form: an id that is not one of
  // them — mistyped, or a motorcycle since sold — leaves the choice open.
  const initial = {
    motorcycleId: idParam(params.motorcycle, motorcycles) ?? null,
    driverId: idParam(params.driver, drivers) ?? null,
  };

  return (
    <FormPage
      title={t("task.newTitle")}
      description={t("task.noneHelp")}
      back={{ href: "/tasks", screen: t("nav.tasks") }}
    >
      <TaskForm today={today} initial={initial} motorcycles={motorcycles} drivers={drivers} />
    </FormPage>
  );
}
