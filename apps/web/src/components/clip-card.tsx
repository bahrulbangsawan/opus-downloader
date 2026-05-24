import { Check, Download, Loader2, TriangleAlert, X } from "lucide-react";

import { cn } from "@opus-downloader/ui/lib/utils";

import type { Clip } from "@/lib/schemas";
import type { DownloadStatus } from "@/lib/store";

// ─────────────────────────────────────────────────────────────────────────
// Presentational clip row — one downloadable clip plus its REAL per-clip
// download progress. All state is passed in; the row owns no logic so the
// route (and TASK-008's bulk controller) can drive `downloadClip`/`cancel`.
//
// Accessibility [WCAG 2.2 AA]:
//  - Progress uses the native <progress> element (implicit role="progressbar"):
//    a known byte total → determinate `value`/`max`; an unknown total
//    (Content-Length absent) → no `value` + an explicit aria-valuetext, so we
//    never render a false percentage or divide by zero.
//  - Each row's status uses a native <output> (implicit live region) plus
//    aria-live="polite", so a screen reader announces queued → downloading →
//    done / cancelled / failed transitions.
//  - Icon-only buttons have explicit, clip-specific accessible names; decorative
//    icons are aria-hidden. Touch targets are ≥2.75rem; focus rings are visible.
//  - Status is never conveyed by colour alone — every state pairs an icon +
//    text with its colour. [1.4.1]
// ─────────────────────────────────────────────────────────────────────────

/** The per-clip download view-state, derived from the live job (if any). */
export type ClipDownloadView = {
  status: DownloadStatus | "idle";
  /** 0–100 once the total is known; ignored while indeterminate. */
  percent: number;
  /** True while downloading with no known Content-Length. */
  indeterminate: boolean;
  loaded: number;
  total: number;
  /** User-safe error copy, present only when status === "error". */
  error?: string;
};

const STATUS_TEXT: Record<ClipDownloadView["status"], string> = {
  idle: "Ready to download",
  queued: "Queued…",
  downloading: "Downloading…",
  retrying: "Retrying…",
  done: "Downloaded",
  error: "Download failed",
};

/** Format a clip's `durationMs` as `m:ss` (or `h:mm:ss` past an hour). */
function formatDuration(durationMs: number): string {
  const totalSeconds = Math.max(0, Math.round(durationMs / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const ss = String(seconds).padStart(2, "0");
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${ss}`;
  }
  return `${minutes}:${ss}`;
}

type ClipCardProps = {
  clip: Clip;
  index: number;
  view: ClipDownloadView;
  onDownload: () => void;
  onCancel: () => void;
};

export function ClipCard({ clip, index, view, onDownload, onCancel }: ClipCardProps) {
  // "retrying" is in-flight too: keep the spinner, the cancel affordance, and
  // the indeterminate/progress treatment active across a re-attempt.
  const isActive =
    view.status === "queued" || view.status === "downloading" || view.status === "retrying";
  const isDone = view.status === "done";
  const isError = view.status === "error";

  // Round the visible score; Opus scores are roughly 0–100.
  const score = typeof clip.score === "number" ? Math.round(clip.score) : undefined;
  const position = String(index + 1).padStart(2, "0");

  // A stable id ties the progressbar's accessible name to the clip title.
  const titleId = `clip-${clip.id}-title`;
  const statusId = `clip-${clip.id}-status`;

  const statusLabel = isError && view.error ? view.error : STATUS_TEXT[view.status];

  // Progressbar semantics via the native <progress> element: a known byte total
  // → determinate (`value`/`max`, exposes aria-valuenow implicitly); an in-flight
  // download with no Content-Length → no `value` (the browser renders an
  // indeterminate bar) plus an explicit aria-valuetext; done/error settle at a
  // definite 100%.
  const indeterminateActive = isActive && view.indeterminate;
  const fillPercent = isDone || isError ? 100 : view.percent;

  return (
    <li className="border-b border-line last:border-0">
      <div className="flex items-start gap-3 py-3.5">
        <span
          aria-hidden="true"
          className="w-6 shrink-0 pt-0.5 text-right font-mono text-xs text-muted tabular-nums"
        >
          {position}
        </span>

        <div className="min-w-0 flex-1">
          <p
            id={titleId}
            className="font-display text-[0.9375rem] font-medium leading-snug text-ink [overflow-wrap:anywhere]"
          >
            {clip.title}
          </p>

          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[0.6875rem] text-muted tabular-nums">
            <span>{formatDuration(clip.durationMs)}</span>
            {score !== undefined ? (
              <>
                <span aria-hidden="true">·</span>
                <span>
                  score <span className="text-ink-soft">{score}</span>
                </span>
              </>
            ) : null}
          </p>

          {/* Per-clip progress + status. The bar only renders while a download
              is in-flight or finished; idle clips stay quiet.

              Native <progress> gives real progressbar semantics for free:
              `value`/`max` → determinate (aria-valuenow implicit); omitting
              `value` → an indeterminate bar. The track + fill are token-styled
              via pseudo-element variants (accent fill, surface-2 track). */}
          {view.status !== "idle" ? (
            <div className="mt-2">
              <progress
                aria-labelledby={titleId}
                {...(indeterminateActive
                  ? { "aria-valuetext": "Downloading, size unknown" }
                  : { value: fillPercent })}
                max={100}
                className={cn(
                  "block h-1.5 w-full appearance-none overflow-hidden rounded-full border-0 bg-surface-2",
                  "[&::-webkit-progress-bar]:rounded-full [&::-webkit-progress-bar]:bg-surface-2",
                  "[&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:transition-[width] [&::-webkit-progress-value]:duration-[120ms] [&::-webkit-progress-value]:ease-out motion-reduce:[&::-webkit-progress-value]:transition-none",
                  "[&::-moz-progress-bar]:rounded-full",
                  isError
                    ? "text-line-strong [&::-moz-progress-bar]:bg-line-strong [&::-webkit-progress-value]:bg-line-strong"
                    : "text-accent [&::-moz-progress-bar]:bg-accent [&::-webkit-progress-value]:bg-accent",
                  indeterminateActive &&
                    "animate-pulse [&::-moz-progress-bar]:bg-accent [&::-webkit-progress-bar]:bg-accent-soft motion-reduce:animate-none",
                )}
              />

              <output
                id={statusId}
                aria-live="polite"
                className={cn(
                  "mt-1 flex items-center gap-1 font-mono text-[0.6875rem] tabular-nums",
                  isError ? "text-ink-soft" : isDone ? "text-accent" : "text-muted",
                )}
              >
                {isActive ? (
                  <Loader2 className="size-3 animate-spin" strokeWidth={2.25} aria-hidden="true" />
                ) : isDone ? (
                  <Check className="size-3" strokeWidth={2.5} aria-hidden="true" />
                ) : isError ? (
                  <TriangleAlert className="size-3" strokeWidth={2.25} aria-hidden="true" />
                ) : null}
                <span>
                  {statusLabel}
                  {view.status === "downloading" && !view.indeterminate ? (
                    <span className="ml-1">{view.percent}%</span>
                  ) : null}
                </span>
              </output>
            </div>
          ) : null}
        </div>

        {/* Action: Cancel while in-flight, otherwise Download / Retry. */}
        {isActive ? (
          <button
            type="button"
            onClick={onCancel}
            aria-label={`Cancel download of ${clip.title}`}
            className={cn(
              "grid size-11 shrink-0 place-items-center rounded-md border border-line-strong bg-surface text-ink-soft outline-none transition-colors duration-[120ms] ease-out",
              "hover:border-line-strong hover:bg-surface-2 hover:text-ink",
              "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
              "active:translate-y-px motion-reduce:transition-none motion-reduce:active:translate-y-0",
            )}
          >
            <X className="size-[1.125rem]" strokeWidth={2.25} aria-hidden="true" />
          </button>
        ) : (
          <button
            type="button"
            onClick={onDownload}
            aria-label={isError ? `Retry download of ${clip.title}` : `Download ${clip.title}`}
            aria-describedby={view.status === "idle" ? undefined : statusId}
            className={cn(
              "grid size-11 shrink-0 place-items-center rounded-md border outline-none transition-colors duration-[120ms] ease-out",
              "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
              "active:translate-y-px motion-reduce:transition-none motion-reduce:active:translate-y-0",
              isDone
                ? "border-accent bg-accent-soft text-accent hover:bg-accent-soft"
                : "border-line text-ink-soft hover:border-accent hover:bg-accent-soft hover:text-accent",
            )}
          >
            {isError ? (
              <TriangleAlert className="size-[1.125rem]" strokeWidth={2.25} aria-hidden="true" />
            ) : (
              <Download className="size-[1.125rem]" strokeWidth={2.25} aria-hidden="true" />
            )}
          </button>
        )}
      </div>
    </li>
  );
}
