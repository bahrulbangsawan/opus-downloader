import { Check, Download, Loader2, TriangleAlert, X } from "lucide-react";
import { useMemo, useRef } from "react";

import { cn } from "@opus-downloader/ui/lib/utils";

import type { DownloadJob } from "@/lib/store";

// ─────────────────────────────────────────────────────────────────────────
// Aggregate bulk-download bar — one sticky control for "download everything".
//
// The route owns the bulk controller (the sequential, failure-tolerant,
// cancellable loop) and just passes the live download jobs + two run flags;
// this component derives the REAL aggregate progress and the four explicit
// states it renders — idle, running, done, error.
//
// Accessibility [WCAG 2.2 AA]:
//  - Progress uses the native <progress> element (implicit role="progressbar"):
//    a determinate `value`/`max` while byte/percent progress is known, or no
//    `value` + an explicit aria-valuetext while a running batch has no totals
//    yet — so we never announce a false percentage or divide by zero.
//  - The status line is a native <output> (implicit live region) with
//    aria-live="polite", announcing "Downloading N of M…" and the final summary
//    so screen-reader users hear batch progress.
//  - Status is never colour-only: every state pairs an icon + text label.
//  - Controls are ≥2.75rem tall with visible focus rings; the bar is full-width
//    on mobile and respects reduced-motion.
// ─────────────────────────────────────────────────────────────────────────

/** What the bulk controller is currently doing (derived from the run flags). */
type BulkPhase = "idle" | "running" | "done" | "error";

export type BulkDownloadBarProps = {
  /** This project's clips, in order — defines the batch + its size. */
  clips: ReadonlyArray<{ id: string }>;
  /** Live download jobs for this project, keyed by clip id. */
  jobsById: ReadonlyMap<string, DownloadJob>;
  /** True while the sequential loop is running. */
  active: boolean;
  /** True once a bulk run has happened this session (gates settled phases). */
  started: boolean;
  /** Start the sequential batch. */
  onStart: () => void;
  /** Abort the in-flight clip and halt the loop. */
  onCancel: () => void;
  /** Clear finished/errored jobs after a settled run. */
  onClear: () => void;
};

/** Retry state of the clip currently in flight (for the live announcement). */
type RetryInfo = {
  /** Current attempt number (>= 2 means a re-attempt is under way). */
  attempt: number;
  /** Attempt budget for that clip. */
  maxAttempts: number;
};

/** REAL aggregate progress derived from the live jobs. */
type BulkProgress = {
  total: number;
  completed: number;
  failed: number;
  /** 0–100; meaningful only when {@link indeterminate} is false. */
  percent: number;
  /** True while running with no known byte totals yet → pulsing bar. */
  indeterminate: boolean;
  /** True when every clip in the batch has finished successfully. */
  allDone: boolean;
  /**
   * Set while the in-flight clip is on a re-attempt (status `"retrying"`), so
   * the status line can announce it; undefined during a normal download.
   */
  retry?: RetryInfo;
  phase: BulkPhase;
};

/**
 * Fold the live jobs into aggregate progress. Prefer bytes —
 * sum(loaded)/sum(total) across jobs with a known total — so the bar tracks
 * real throughput; fall back to #settled / #total when no byte totals exist
 * yet, and render indeterminate while a run has neither signal. Settled phases
 * (done/error) only surface after a run THIS session so leftover per-clip job
 * rows don't make a freshly-loaded page look finished.
 *
 * RETRY-AWARE & NON-REGRESSING by construction:
 *  - A `"done"` clip ALWAYS contributes its FULL `total` to both numerator and
 *    denominator (a finished clip is 100% of its bytes regardless of stale
 *    `loaded`), so the aggregate can't sag when a *different* clip restarts.
 *  - On a retry the orchestrator resets the in-flight clip's `loaded` to 0 while
 *    keeping `total`. That single clip's byte contribution legitimately drops;
 *    we surface its `retrying` attempt so the dip is announced, and the caller
 *    holds a monotonic floor so the BAR itself never visibly moves backwards.
 */
function computeProgress(
  clips: ReadonlyArray<{ id: string }>,
  jobsById: ReadonlyMap<string, DownloadJob>,
  active: boolean,
  started: boolean,
): BulkProgress {
  const total = clips.length;
  let completed = 0;
  let failed = 0;
  let bytesLoaded = 0;
  let bytesTotal = 0;
  let retry: RetryInfo | undefined;

  for (const clip of clips) {
    const job = jobsById.get(clip.id);
    if (!job) continue;
    if (job.status === "done") {
      completed += 1;
      // A done clip is fully complete: count it at 100% of its own bytes so a
      // later clip resetting on retry can never pull the aggregate down.
      if (job.total > 0) {
        bytesTotal += job.total;
        bytesLoaded += job.total;
      }
      continue;
    }
    if (job.status === "error") failed += 1;
    // The in-flight clip on a re-attempt drives the "Retrying…" announcement.
    if (job.status === "retrying") {
      retry = { attempt: job.attempt, maxAttempts: job.maxAttempts };
    }
    if (job.total > 0) {
      bytesTotal += job.total;
      bytesLoaded += Math.min(job.loaded, job.total);
    }
  }

  const settled = completed + failed;
  const allDone = total > 0 && completed >= total;
  let percent = 0;
  let indeterminate = false;
  if (bytesTotal > 0) {
    percent = Math.min(100, Math.max(0, Math.round((bytesLoaded / bytesTotal) * 100)));
  } else if (total > 0 && settled > 0) {
    percent = Math.round((settled / total) * 100);
  } else {
    indeterminate = active;
  }

  // A run that finished every clip is "done"; one halted (cancelled) before
  // completing them all is "error" — failures still noted in the summary.
  const phase: BulkPhase = active
    ? "running"
    : !started
      ? "idle"
      : allDone
        ? "done"
        : "error";

  return { total, completed, failed, percent, indeterminate, allDone, retry, phase };
}

/** Build the human + screen-reader summary line for the current phase. */
function summarize({ phase, total, completed, failed, retry }: BulkProgress): string {
  const settled = completed + failed;
  switch (phase) {
    case "running": {
      // `completed` clips are behind us; the clip being worked is the next one.
      // (Done is the durable "behind us" signal — a resumed run skips those.)
      const current = Math.min(completed + 1, total);
      const tail = failed > 0 ? ` · ${failed} failed` : "";
      // A re-attempt on the in-flight clip is announced explicitly (it's still
      // in-flight, not settled), so a screen reader hears the retry — and the
      // attempt counter explains why the per-clip bytes momentarily reset.
      if (retry && retry.attempt > 1) {
        return `Retrying clip ${current} of ${total} (attempt ${retry.attempt}/${retry.maxAttempts})…${tail}`;
      }
      return `Downloading ${current} of ${total}…${tail}`;
    }
    case "done":
      return failed > 0
        ? `Finished — ${completed} downloaded, ${failed} failed`
        : `All ${completed} clips downloaded`;
    case "error":
      return `Stopped — ${completed} downloaded, ${failed} failed`;
    default:
      return `${total} ${total === 1 ? "clip" : "clips"} ready to download`;
  }
}

export function BulkDownloadBar({
  clips,
  jobsById,
  active,
  started,
  onStart,
  onCancel,
  onClear,
}: BulkDownloadBarProps) {
  const progress = useMemo(
    () => computeProgress(clips, jobsById, active, started),
    [clips, jobsById, active, started],
  );
  const { phase, total, failed, percent, indeterminate, allDone } = progress;

  const isRunning = phase === "running";
  const isDone = phase === "done";
  const isError = phase === "error";
  const settled = isDone || isError;

  const summary = summarize(progress);

  // ── Monotonic floor: the bar must never visibly move backwards mid-run ──────
  // On a retry the in-flight clip's `loaded` resets to 0 (its `total` stays),
  // so the raw aggregate percent can dip. We hold the highest percent seen this
  // run in a ref and clamp the displayed value up to it, then reset the floor
  // when a FRESH run begins (active flips false→true from idle/settled). Refs
  // only — no state, no effect — so this never triggers a re-render loop.
  const floorRef = useRef(0);
  const wasActiveRef = useRef(false);
  if (active && !wasActiveRef.current) floorRef.current = 0; // fresh run starts
  if (!active) floorRef.current = 0; // settled/idle: nothing to hold
  wasActiveRef.current = active;
  // Clamp the running percent up to the floor; raise the floor to match.
  const runningPercent = Math.max(percent, floorRef.current);
  if (active) floorRef.current = runningPercent;

  // The settled bar always reads as fully complete; a running indeterminate run
  // has no meaningful value (announce via aria-valuetext instead).
  const fillPercent = settled ? 100 : runningPercent;
  const showIndeterminate = isRunning && indeterminate;

  // Primary-button label. The bulk loop is RESUME-AWARE (it skips clips already
  // `done`), so after a settled run that left work behind — a cancelled batch or
  // one with failed clips — the button continues from the first not-done clip
  // and reads "Resume"; only when every clip finished is it a fresh full
  // re-download ("Download again"). A first, never-run batch reads "Download all".
  const startLabel = settled ? (allDone ? "Download again" : "Resume") : "Download all";

  return (
    <div
      // Sticky just above the page's bottom padding so it never hides the last
      // clip; full-width on mobile, no horizontal overflow.
      className="sticky bottom-3 z-40 mt-6"
    >
      <div className="rounded-lg border border-line-strong bg-paper/95 p-3 shadow-sm backdrop-blur-sm">
        {/* Aggregate progress — native <progress> gives real progressbar
            semantics for free (aria-valuenow/min/max implicit). A running batch
            with no known totals omits `value` (indeterminate bar) + carries an
            explicit aria-valuetext; everything else settles at a definite value.
            The track + fill are token-styled via pseudo-element variants. */}
        <progress
          aria-label="Bulk download progress"
          {...(showIndeterminate
            ? { "aria-valuetext": "Downloading, size unknown" }
            : { value: Math.round(fillPercent) })}
          max={100}
          className={cn(
            "block h-1.5 w-full appearance-none overflow-hidden rounded-full border-0 bg-surface-2",
            "[&::-webkit-progress-bar]:rounded-full [&::-webkit-progress-bar]:bg-surface-2",
            "[&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:transition-[width] [&::-webkit-progress-value]:duration-[120ms] [&::-webkit-progress-value]:ease-out motion-reduce:[&::-webkit-progress-value]:transition-none",
            "[&::-moz-progress-bar]:rounded-full",
            isError
              ? "text-line-strong [&::-moz-progress-bar]:bg-line-strong [&::-webkit-progress-value]:bg-line-strong"
              : "text-accent [&::-moz-progress-bar]:bg-accent [&::-webkit-progress-value]:bg-accent",
            showIndeterminate &&
              "animate-pulse [&::-moz-progress-bar]:bg-accent [&::-webkit-progress-bar]:bg-accent-soft motion-reduce:animate-none",
          )}
        />

        <div className="mt-3 flex items-center gap-3">
          {/* Status: icon + text (never colour alone) + polite live region. */}
          <output
            aria-live="polite"
            className={cn(
              "flex min-w-0 flex-1 items-center gap-1.5 font-mono text-xs tabular-nums",
              isError ? "text-ink-soft" : isDone && failed === 0 ? "text-accent" : "text-muted",
            )}
          >
            {isRunning ? (
              <Loader2 className="size-3.5 shrink-0 animate-spin" strokeWidth={2.25} aria-hidden="true" />
            ) : isDone && failed === 0 ? (
              <Check className="size-3.5 shrink-0" strokeWidth={2.5} aria-hidden="true" />
            ) : settled ? (
              <TriangleAlert className="size-3.5 shrink-0" strokeWidth={2.25} aria-hidden="true" />
            ) : (
              <Download className="size-3.5 shrink-0" strokeWidth={2.25} aria-hidden="true" />
            )}
            <span className="truncate">{summary}</span>
          </output>

          {/* Action — Cancel while running, Start otherwise. A settled run also
              offers a quiet "Clear" to prune finished/errored job rows. */}
          {isRunning ? (
            <button
              type="button"
              onClick={onCancel}
              className={cn(
                "inline-flex min-h-[2.75rem] shrink-0 items-center gap-1.5 rounded-md border border-line-strong bg-surface px-3.5 text-sm font-medium text-ink-soft outline-none transition-colors duration-[120ms] ease-out",
                "hover:bg-surface-2 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
                "active:translate-y-px motion-reduce:transition-none motion-reduce:active:translate-y-0",
              )}
            >
              <X className="size-4" strokeWidth={2.25} aria-hidden="true" />
              Cancel all
            </button>
          ) : (
            <div className="flex shrink-0 items-center gap-2">
              {settled ? (
                <button
                  type="button"
                  onClick={onClear}
                  className={cn(
                    "inline-flex min-h-[2.75rem] items-center rounded-md px-3 text-sm font-medium text-muted outline-none transition-colors duration-[120ms] ease-out",
                    "hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
                    "active:translate-y-px motion-reduce:transition-none motion-reduce:active:translate-y-0",
                  )}
                >
                  Clear
                </button>
              ) : null}
              <button
                type="button"
                onClick={onStart}
                disabled={total === 0}
                className={cn(
                  "inline-flex min-h-[2.75rem] shrink-0 items-center gap-1.5 rounded-md bg-accent px-3.5 text-sm font-medium text-on-accent outline-none transition-colors duration-[120ms] ease-out",
                  "hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
                  "active:translate-y-px motion-reduce:transition-none motion-reduce:active:translate-y-0",
                  "disabled:cursor-not-allowed disabled:opacity-40 disabled:active:translate-y-0",
                )}
              >
                <Download className="size-4" strokeWidth={2.25} aria-hidden="true" />
                {startLabel}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
