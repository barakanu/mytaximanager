import type { ReactNode } from "react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Stamp } from "@/components/navigation/app-navigation";
import { BuildFooter } from "@/components/layout/build-footer";

/**
 * Shared chrome for screens outside the application shell: sign-in and the
 * forced password change. One brand mark and column width, so the two cannot
 * drift apart. Each page supplies its own title under the brand.
 *
 * The door is the one screen that shows the name large: the mark, the name
 * at a title's size, and the one line that says what this is. The mark and
 * the name return to the public front door, the same way the public header
 * does. Inside, the rail wears the same mark small and the screens speak
 * for themselves.
 */
export default async function AuthLayout({ children }: { children: ReactNode }) {
  const app = await getTranslations("app");

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-sm flex-col gap-8 px-6 py-12">
      <main className="flex flex-1 flex-col justify-center gap-8">
        <div className="flex flex-col items-start gap-4">
          <Link
            href="/"
            className="text-ink flex flex-col items-start gap-4"
            data-testid="auth-home"
          >
            <Stamp size="lg" />
            <span className="display text-xl">{app("name")}</span>
          </Link>
          <p className="text-ink-muted -mt-3 text-base">{app("tagline")}</p>
        </div>
        {children}
      </main>
      <BuildFooter placement="page" />
    </div>
  );
}
