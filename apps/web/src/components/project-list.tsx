import type { ReactNode } from "react";

import { FolderPlus, Loader2, TriangleAlert } from "lucide-react";

import { ProjectCard } from "@/components/project-card";
import type { ProjectRecord } from "@/lib/store";

// ─────────────────────────────────────────────────────────────────────────
// Projects list for `/` — renders the user-added registry as a responsive
// card grid, plus EXPLICIT loading / error / empty states.
//
//  • Mobile-first grid: 1 column (xs) → 2 (sm) → 3 (lg), token-based gaps.
//  • Empty state explains how to add the first project (the form is the only
//    entry point, since there is no list-projects API).
//  • Loading uses a semantic <output> live region; error and empty reuse one
//    bordered status panel for visual consistency. Colour is never the sole
//    signal — every state pairs an icon with text. [WCAG 2.2 AA · 1.4.1]
// ─────────────────────────────────────────────────────────────────────────

export type ProjectListProps = {
  projects: ProjectRecord[];
  isLoading: boolean;
  isError: boolean;
};

export function ProjectList({ projects, isLoading, isError }: ProjectListProps) {
  if (isError) {
    return statusPanel({
      icon: <TriangleAlert className="size-5 text-accent-strong" aria-hidden="true" />,
      title: "Couldn't load your projects",
      body: "Your saved projects couldn't be read from this browser. Reload the page to try again.",
    });
  }

  if (isLoading) {
    return (
      <output className="flex items-center justify-center gap-2 py-12 text-muted">
        <Loader2 className="size-5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
        <span className="sr-only">Loading projects…</span>
      </output>
    );
  }

  if (projects.length === 0) {
    return statusPanel({
      icon: <FolderPlus className="size-5 text-accent" aria-hidden="true" />,
      title: "No projects yet",
      body: "Paste an Opus project ID in the field above and select Add. It's saved in this browser only — there's no account and nothing is uploaded.",
    });
  }

  return (
    <>
      <h2 className="sr-only">Your projects</h2>
      <ul className="divide-y divide-line rounded-lg border border-line">
        {projects.map((project) => (
          <ProjectCard key={project.projectId} project={project} />
        ))}
      </ul>
    </>
  );
}

/** Shared bordered panel for the error + empty states. Plain render helper. */
function statusPanel({
  icon,
  title,
  body,
}: {
  icon: ReactNode;
  title: string;
  body: string;
}) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-line bg-surface px-6 py-12 text-center">
      <span className="grid size-10 place-items-center rounded-full bg-accent-soft">{icon}</span>
      <div className="max-w-[24rem]">
        <p className="font-display text-base font-medium tracking-tight text-ink">{title}</p>
        <p className="mt-1 text-sm leading-relaxed text-muted">{body}</p>
      </div>
    </div>
  );
}
