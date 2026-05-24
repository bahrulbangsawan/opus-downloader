import { HeadContent, Link, Outlet, createRootRouteWithContext } from "@tanstack/react-router";
import { Agentation } from "agentation";
import { ArrowDownToLine, Settings } from "lucide-react";

import { useApiKey } from "@/lib/api-key";

import "../index.css";

export interface RouterAppContext {}

export const Route = createRootRouteWithContext<RouterAppContext>()({
  component: RootComponent,
  head: () => ({
    meta: [
      { title: "Opus Downloader" },
      { name: "description", content: "Browse your Opus projects and download their clips." },
    ],
  }),
});

function RootComponent() {
  // Surface a setup nudge on the Settings link until the user adds their key.
  const { hasKey } = useApiKey();

  return (
    <>
      <HeadContent />
      <div className="flex min-h-dvh flex-col overflow-x-hidden">
        <header className="sticky top-0 z-50 border-b border-line bg-paper/85 backdrop-blur-sm">
          <nav
            aria-label="Primary"
            className="mx-auto flex w-full max-w-[34rem] items-center justify-between gap-3 px-4 py-2 sm:px-6 md:px-8 lg:px-12"
          >
            <Link
              to="/"
              className="flex min-h-[2.75rem] items-center gap-2.5 rounded-md outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              <span className="grid size-7 place-items-center rounded-md bg-accent-soft text-accent">
                <ArrowDownToLine className="size-4" strokeWidth={2.25} />
              </span>
              <span className="font-display text-base font-semibold tracking-tight text-ink">
                Opus Downloader
              </span>
            </Link>

            <Link
              to="/settings"
              aria-label={hasKey ? "Settings" : "Settings — API key not set"}
              className="relative grid size-11 place-items-center rounded-md text-ink-soft outline-none transition-colors duration-[120ms] ease-out hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent motion-reduce:transition-none"
              activeProps={{ className: "text-accent" }}
            >
              <Settings className="size-5" strokeWidth={2} aria-hidden="true" />
              {!hasKey ? (
                <span
                  className="absolute right-2 top-2 size-2 rounded-full bg-accent ring-2 ring-paper"
                  aria-hidden="true"
                />
              ) : null}
            </Link>
          </nav>
        </header>

        <main className="mx-auto w-full min-w-0 max-w-[34rem] flex-1 overflow-y-auto overflow-x-hidden px-4 pb-16 pt-7 sm:px-6 md:px-8 lg:px-12">
          <Outlet />
        </main>

        <footer className="mx-auto w-full max-w-[34rem] px-4 pb-8 sm:px-6 md:px-8 lg:px-12">
          <p className="border-t border-line pt-5 font-mono text-xs leading-relaxed text-muted">
            Runs entirely in your browser: no account, no upload, nothing leaves your device.
          </p>
        </footer>
      </div>

      {/* Dev-only visual annotation toolbar. `import.meta.env.DEV` is statically
          replaced with `false` in production builds, so this (and its import,
          since the package is sideEffect-free) is tree-shaken from the bundle. */}
      {import.meta.env.DEV && <Agentation />}
    </>
  );
}
