import { useLiveQuery } from "@tanstack/react-db";
import { createFileRoute } from "@tanstack/react-router";
import { KeyRound } from "lucide-react";

import { AddProjectForm } from "@/components/add-project-form";
import { ApiKeyForm } from "@/components/api-key-form";
import { ProjectList } from "@/components/project-list";
import { useApiKey } from "@/lib/api-key";
import { projectsCollection } from "@/lib/store";

export const Route = createFileRoute("/")({
  component: ProjectsView,
});

// ─────────────────────────────────────────────────────────────────────────
// Projects list (`/`).
//
// There is no list-projects API, so the list IS the localStorage registry the
// user builds by adding project IDs. We read it reactively from TanStack DB
// via `useLiveQuery` (query-function overload → typed `data`, `isLoading`,
// `isError`), newest first. The add-by-ID form and the card grid (with its
// loading / error / empty states) live in dedicated components alongside
// `components/clip-card.tsx`, keeping this route file to a single component.
// ─────────────────────────────────────────────────────────────────────────

function ProjectsView() {
  const {
    data: projects,
    isLoading,
    isError,
  } = useLiveQuery(
    (q) =>
      q.from({ project: projectsCollection }).orderBy(({ project }) => project.addedAt, "desc"),
    [],
  );

  const { hasKey } = useApiKey();

  return (
    <section>
      <header className="mb-6">
        <h1 className="font-display text-xl font-semibold tracking-tight text-ink">Projects</h1>
        <p className="mt-1 font-mono text-xs text-muted tabular-nums">
          Add an Opus project by ID, then open it to download its clips.
        </p>
      </header>

      {!hasKey ? (
        <div className="mb-6 rounded-md border border-accent/25 bg-accent-soft/50 p-4">
          <div className="flex items-start gap-2.5">
            <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-md bg-accent-soft text-accent">
              <KeyRound className="size-4" strokeWidth={2.25} aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2 className="font-display text-sm font-semibold text-ink">
                Connect your Opus account
              </h2>
              <p className="mt-0.5 text-xs leading-relaxed text-ink-soft">
                Add your Opus API key to load and download clips. It stays in this browser.
              </p>
            </div>
          </div>
          <div className="mt-3">
            <ApiKeyForm />
          </div>
        </div>
      ) : null}

      <AddProjectForm />

      <div className="mt-8">
        <ProjectList projects={projects ?? []} isLoading={isLoading} isError={isError} />
      </div>
    </section>
  );
}
