import { Link, createFileRoute } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";

import { ApiKeyForm } from "@/components/api-key-form";

// ─────────────────────────────────────────────────────────────────────────
// Settings (`/settings`) — manage the local-first Opus API key.
//
// The only setting today is the API key. It lives in `localStorage` (see
// `lib/api-key.ts`); this page just hosts the reusable `ApiKeyForm` plus a
// plain-language note about where everything is stored. No account, no server.
// ─────────────────────────────────────────────────────────────────────────

export const Route = createFileRoute("/settings")({
  component: SettingsView,
});

function SettingsView() {
  return (
    <section>
      <Link
        to="/"
        className="-ml-1 inline-flex min-h-[2.75rem] items-center gap-1.5 rounded-md px-1 py-0.5 font-mono text-xs text-muted outline-none transition-colors duration-[120ms] ease-out hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent motion-reduce:transition-none"
      >
        <ArrowLeft className="size-3.5" strokeWidth={2.25} aria-hidden="true" /> Projects
      </Link>

      <header className="mt-3 mb-6">
        <h1 className="font-display text-2xl font-semibold leading-tight tracking-tight text-ink">
          Settings
        </h1>
        <p className="mt-1.5 font-mono text-xs text-muted">
          Connect your Opus account to load and download clips.
        </p>
      </header>

      <div className="rounded-md border border-line bg-surface/60 p-4">
        <ApiKeyForm />
      </div>

      <p className="mt-6 border-t border-line pt-5 text-xs leading-relaxed text-muted">
        Everything here is local-first. Your API key, the projects you add, and your download
        queue are stored only in this browser and never leave your device except to talk to Opus.
        Clearing your browser data — or removing the key above — wipes it.
      </p>
    </section>
  );
}
