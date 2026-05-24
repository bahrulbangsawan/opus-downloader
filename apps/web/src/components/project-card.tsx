import { Clapperboard, X } from "lucide-react";

import { Link } from "@tanstack/react-router";

import { cn } from "@opus-downloader/ui/lib/utils";

import { removeProject } from "@/lib/store";
import type { ProjectRecord } from "@/lib/store";

// ─────────────────────────────────────────────────────────────────────────
// Presentational project card for the projects list (`/`). One registry entry
// → one row: a leading accent glyph for identity, the project's name + meta,
// and an independently-clickable remove control.
//
// Naming: the Opus API has no project-level title, so the projectId IS the
// name. When it stands in as the name it's rendered in mono — the identifier
// it is — with the clip count (or, until that's known, the added date) as a
// supporting meta line so a card never reads as nameless.
//
// Layout: the row is two flex SIBLINGS — a full-width navigating <Link> and a
// trailing remove <button>. Side by side (not the button layered over the
// link) means the two controls never overlap and there's one clear affordance
// on each side; the whole link area opens the project.
//
// Accessibility [WCAG 2.2 AA]:
//  - The card link and the remove button are separate, individually focusable
//    controls; clicking remove can never navigate (it isn't inside the link).
//  - The icon-only remove button has a project-specific accessible name;
//    decorative icons are aria-hidden. Targets meet SC 2.5.8 (remove button
//    ≥2.25rem, link row ≥2.75rem) and the focus ring is always visible. Motion
//    respects `prefers-reduced-motion`.
//  - No information is conveyed by colour alone — the label/count/date is text.
// ─────────────────────────────────────────────────────────────────────────

/** Short, locale-aware "added" date for the meta line (e.g. "May 24, 2026"). */
function formatAddedDate(timestamp: number): string {
  return new Date(timestamp).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function ProjectCard({ project }: { project: ProjectRecord }) {
  const label = project.title ?? project.projectId;
  const countText =
    typeof project.clipCount === "number"
      ? `${project.clipCount} clip${project.clipCount === 1 ? "" : "s"}`
      : null;

  // Meta line: surface the raw id when a title takes the primary slot, then the
  // clip count when known — otherwise the added date, so the line is never empty
  // (an empty meta line is what made an untitled project read as having no name).
  const metaParts: string[] = [];
  if (project.title) metaParts.push(project.projectId);
  metaParts.push(countText ?? `Added ${formatAddedDate(project.addedAt)}`);
  const meta = metaParts.join(" · ");

  return (
    <li className="flex items-center transition-colors duration-[120ms] ease-out hover:bg-surface motion-reduce:transition-none first:rounded-t-lg last:rounded-b-lg">
      <Link
        to="/project/$projectId"
        params={{ projectId: project.projectId }}
        className="flex min-w-0 flex-1 items-center gap-3 py-3 pl-3 pr-2 outline-none focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
      >
        <span
          aria-hidden="true"
          className="grid size-9 shrink-0 place-items-center rounded-md bg-accent-soft text-accent"
        >
          <Clapperboard className="size-[1.125rem]" strokeWidth={2} />
        </span>
        <div className="min-w-0 flex-1">
          <p
            className={cn(
              "truncate text-sm font-medium text-ink",
              project.title ? "font-display" : "font-mono",
            )}
          >
            {label}
          </p>
          <p className="mt-0.5 truncate font-mono text-xs text-muted tabular-nums">{meta}</p>
        </div>
      </Link>
      <button
        type="button"
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          removeProject(project.projectId);
        }}
        aria-label={`Remove ${label}`}
        className="mr-2 grid size-9 shrink-0 place-items-center rounded-md text-muted outline-none transition-colors duration-[120ms] ease-out hover:bg-surface-2 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent motion-reduce:transition-none"
      >
        <X className="size-4" strokeWidth={2} aria-hidden="true" />
      </button>
    </li>
  );
}
