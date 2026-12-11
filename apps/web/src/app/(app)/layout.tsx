import { type ReactNode, Suspense } from "react";
import { getTranslations } from "next-intl/server";
import { FleetStatus, isFleetManager, utcCalendarDaysUntil } from "@mtm/domain";
import { fleetBillingView, isEmailConfigured } from "@mtm/services";
import { requireUser } from "@/lib/session";
import { AppNavigation } from "@/components/navigation/app-navigation";
import { CurrentTitle } from "@/components/navigation/current-title";
import { SyncIndicator } from "@/features/offline/sync-indicator";
import { RefusedPhotos } from "@/features/offline/refused-photos";
import { QueueOwner } from "@/features/offline/queue-owner";
import { ServiceWorkerRegistrar } from "@/components/layout/service-worker";
import { PageViews } from "@/components/layout/page-views";
import { InstallPrompt } from "@/components/layout/install-prompt";
import { ToastProvider } from "@/components/ui/toast";
import { signOut } from "@/app/actions/auth";
import { readDeviceToken } from "@/lib/device";
import { homeFor } from "@/lib/offline/home";
import { PendingSubmit } from "@/components/ui/action-form";
import { BuildFooter } from "@/components/layout/build-footer";
import { SubscriptionNudgeBanner } from "@/features/billing/subscription-nudge";
import { WriteBlockedBanner } from "@/features/billing/write-blocked-banner";
import { EmailVerifyBanner } from "@/features/identity/email-verify-banner";
import { NoticesBanner } from "@/features/identity/notices-banner";
import { SetupNextBanner } from "@/features/identity/setup-next-banner";
import { StepUpProvider } from "@/features/identity/use-step-up-factors";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const user = await requireUser();
  const t = await getTranslations("nav");
  const common = await getTranslations("common");
  // Whether this browser holds an unlock code. That is the person who signs
  // out at night expecting four digits in the morning, and for whom the cost
  // of signing out — the day's page kept for a start with no network is
  // dropped, on purpose, for whoever holds the phone next — is worth a line.
  const trustedDevice = (await readDeviceToken()) !== null;
  const fleet = await fleetBillingView(user.fleetId);
  const billing = await getTranslations("billing");
  const standing = (() => {
    if (!fleet || !isFleetManager(user.role)) return null;
    if (!fleet.mayWrite) return billing("railClosed");
    if (fleet.pendingDeclaration) return billing("railPending");
    if (fleet.status === FleetStatus.TRIAL && fleet.trialEndsAt) {
      return billing("railTrial", { days: utcCalendarDaysUntil(fleet.trialEndsAt, new Date()) });
    }
    if (fleet.paidThroughOn) {
      return billing("railPaid", { days: utcCalendarDaysUntil(fleet.paidThroughOn, new Date()) });
    }
    return null;
  })();

  // Rendered once here and handed to the navigation, which places it in the
  // rail on a wide screen and inside the menu on a phone. One form, two
  // positions — rather than two forms that can drift apart.
  const signOutForm = (
    <form action={signOut} className="flex flex-col gap-1">
      <PendingSubmit
        variant="ghost"
        size="sm"
        icon="signOut"
        block
        className="justify-start"
        data-testid="sign-out"
      >
        {t("signOut")}
      </PendingSubmit>
      {trustedDevice ? (
        <p className="text-ink-faint px-3 text-xs" data-testid="sign-out-hint">
          {t("signOutHint")}
        </p>
      ) : null}
    </form>
  );

  return (
    <ToastProvider>
      <StepUpProvider factors={{ passkey: user.hasPasskey, totp: user.hasTotp }}>
        <div
          className="min-h-dvh md:grid md:grid-cols-[16.5rem_minmax(0,1fr)]"
          data-home-href={homeFor(user.role)}
        >
          <ServiceWorkerRegistrar />
          {/* One place counts the screens people use, in the browser, on arrival.
            The query is read inside the boundary, so it does not hold the shell. */}
          <Suspense fallback={null}>
            <PageViews />
          </Suspense>

          {/* First of everything that touches the queue, so nothing can be queued
          before the account it belongs to is named. Keyed by account: what the
          previous person's tab left named must not outlive their session. */}
          <QueueOwner key={user.id} ownerId={user.id} role={user.role} />

          {/* First thing a keyboard reaches: ten navigation links is a long way to
          tab past on every single page. */}
          <a
            href="#content"
            className="focus:rounded-control focus:bg-accent focus:text-accent-ink sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:px-4 focus:py-3 focus:text-sm focus:font-medium"
          >
            {common("skipToContent")}
          </a>

          <AppNavigation
            role={user.role}
            user={{ name: user.name, role: user.role, ...(fleet ? { fleet: fleet.name } : {}) }}
            standing={standing}
            signOut={signOutForm}
          />

          <div className="app-content flex min-h-dvh min-w-0 flex-col">
            {/* On a phone, the bar that says where you are once the page's own
            title has scrolled under it; until then `globals.css` leaves it
            undrawn and the page starts in its row. On a desk the page's own
            title does that, and the bar keeps only the sync badge, sitting
            in the top-right corner of the content; while the badge has
            something to say, `globals.css` moves the page down under it so it
            never shares the corner with the page's own actions. */}
            <header
              // Opaque, not blurred: a blurred sticky layer is what stutters
              // while a modest phone scrolls a long page under it.
              className={
                "border-line bg-surface-0 sticky top-0 z-(--z-header) flex items-center justify-between gap-4 border-b px-4 py-2 " +
                "md:pointer-events-none md:absolute md:top-0 md:right-0 md:border-0 md:bg-transparent md:px-8 md:py-4"
              }
            >
              <div className="min-w-0 md:hidden">
                {/* It reads the address's query; a boundary of its own keeps
                  that from deciding how the rest of the shell is rendered. */}
                <Suspense fallback={null}>
                  <CurrentTitle role={user.role} />
                </Suspense>
              </div>
              <div className="sync-slot pointer-events-auto flex min-h-9 items-center justify-end gap-3">
                {/* Only a manager records entries through the queue — `/api/sync`
                refuses everyone else — so only a manager's pages carry the
                badge that shows and drains them. A partner's photographs are
                drained by `QueueOwner` above, which has no figures to report;
                the one thing it can leave behind, a photograph the server
                refused, gets a badge of its own, read from the device alone.
                Keyed by account: another person signing in on this device gets
                a fresh view of the queue, not the previous one's state. */}
                {isFleetManager(user.role) ? (
                  <SyncIndicator key={user.id} ownerId={user.id} />
                ) : (
                  <RefusedPhotos key={user.id} ownerId={user.id} />
                )}
              </div>
            </header>

            {/* The main region takes the height the page leaves free, so the
            footer sits at the foot of the screen on a short page and after the
            content on a long one — the same place on every screen. The bottom
            navigation floats over the content on small screens; the footer
            reserves room for it and for the home indicator. */}
            <main id="content" className="relative flex-1 px-4 pt-5 md:px-8 md:pt-8 lg:px-10">
              <InstallPrompt />
              {/* Asked only where a link can be sent: with no mail going out,
                  the line stood above every page for good, its button
                  promising a link that could never arrive. */}
              {user.email && !user.emailVerifiedAt && isEmailConfigured() ? (
                <EmailVerifyBanner />
              ) : null}
              <SetupNextBanner fleetId={user.fleetId} userId={user.id} role={user.role} />
              <NoticesBanner userId={user.id} />
              <WriteBlockedBanner fleetId={user.fleetId} role={user.role} />
              <SubscriptionNudgeBanner fleetId={user.fleetId} role={user.role} />
              {children}
            </main>
            <BuildFooter />
          </div>
        </div>
      </StepUpProvider>
    </ToastProvider>
  );
}
