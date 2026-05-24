import { useQuery } from "@tanstack/react-query";
import { eq, useLiveQuery } from "@tanstack/react-db";
import { Link, createFileRoute } from "@tanstack/react-router";
import { ArrowLeft, FileVideo, KeyRound, RefreshCw, TriangleAlert } from "lucide-react";
import { useCallback, useMemo, useRef, useState } from "react";

import { cn } from "@opus-downloader/ui/lib/utils";

import { BulkDownloadBar } from "@/components/bulk-download-bar";
import { ClipCard, type ClipDownloadView } from "@/components/clip-card";
import { DownloadError, downloadWithProgress, toFilename } from "@/lib/download";
import { AppError, clipsByProjectQueryOptions } from "@/lib/opus-api";
import type { Clip } from "@/lib/schemas";
import {
  DEFAULT_MAX_ATTEMPTS,
  type DownloadJob,
  clearFinishedJobs,
  downloadJobsCollection,
  enqueueDownload,
  removeJob,
  setJobAttempt,
  setJobProgress,
  setJobStatus,
} from "@/lib/store";

// ─────────────────────────────────────────────────────────────────────────
// Project detail — real clips + REAL per-clip download progress.
//
//  • Clips come from TanStack Query (`clipsByProjectQueryOptions`) — explicit
//    loading / error / empty states, no static data.
//  • Each clip's progress is driven by the live download-job row in TanStack
//    DB (`useLiveQuery` on `downloadJobsCollection`), so the bar reflects real
//    bytes streamed by `downloadWithProgress`, not a timed animation.
//  • `downloadClip(clip)` is the single, reusable per-clip download flow:
//    enqueue → stream with progress → settle done/error, with a per-clip
//    AbortController so a download can be cancelled. It resolves on completion
//    so the bulk controller can `await` it in sequence.
//  • The bulk controller (`startBulk`/`cancelBulk`) processes every clip ONE AT
//    A TIME by awaiting `downloadClip`, tolerating per-clip failures (it logs an
//    error row and continues), and is held in a ref so re-renders never restart
//    a run. `cancelBulk` aborts the in-flight clip and halts the loop. The
//    aggregate bar reads REAL progress from the same live jobs (bytes when
//    totals are known, else done/total).
//
// Security: titles/descriptions are React-escaped (never dangerouslySetInnerHTML)
// and every saved filename goes through `toFilename`; the download engine
// allowlists the https URL before any fetch. [V1 · ASVS V1.3 · V12]
// ─────────────────────────────────────────────────────────────────────────

export const Route = createFileRoute("/project/$projectId")({
  component: ProjectView,
});

/** Mirror of the store's id charset so a malformed route param fails closed. */
const PROJECT_ID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;

/**
 * Map a live download job to the presentational view consumed by `ClipCard`.
 * No job → an idle clip. `percent` is only meaningful when a byte total exists.
 */
function toView(job: DownloadJob | undefined): ClipDownloadView {
  if (!job) {
    return { status: "idle", percent: 0, indeterminate: false, loaded: 0, total: 0 };
  }
  const indeterminate = job.total === 0;
  const percent = indeterminate
    ? 0
    : Math.min(100, Math.max(0, Math.round((job.loaded / job.total) * 100)));
  return {
    status: job.status,
    percent,
    indeterminate,
    loaded: job.loaded,
    total: job.total,
    error: job.error,
  };
}

/**
 * Per-clip + bulk download controllers for one project.
 *
 *  • `downloadClip(clip)` — the single reusable per-clip flow: enqueue → stream
 *    with progress → settle done/error, with a per-clip AbortController so it can
 *    be cancelled. It resolves on completion so the bulk loop can `await` it.
 *  • `startBulk()` — ONE-CLICK, SEQUENTIAL, FAILURE-TOLERANT, CANCELLABLE. It
 *    processes every clip one at a time (`await downloadClip`), continues past a
 *    failed clip (recording an error row), and stops cleanly when done. The run
 *    is held in a ref so re-renders never restart it, and a start-guard blocks a
 *    second concurrent run. `cancelBulk()` aborts the in-flight clip and halts
 *    the loop; `clearBulk()` prunes finished jobs and resets the bar to idle.
 *  • `bulkActive` drives the running UI; `bulkStarted` gates the settled phases
 *    so leftover persisted jobs don't make a freshly-loaded page look finished.
 *
 * Downloading already-rendered clips is FREE (not a charged Opus op), so the
 * bulk action needs no per-item confirmation.
 */
function useClipDownloads(projectId: string, clips: ReadonlyArray<Clip> | undefined) {
  // One AbortController per in-flight clip id, so Cancel aborts exactly one.
  const controllers = useRef(new Map<string, AbortController>());

  const downloadClip = useCallback(
    // `position` is the clip's 1-based number in the list (the same value shown
    // by `ClipCard`), so the saved file is named `NN.<slug>.mp4` — e.g. 01.intro.mp4.
    async (clip: Clip, position: number) => {
      // Don't double-start an in-flight clip.
      if (controllers.current.has(clip.id)) return;

      const controller = new AbortController();
      controllers.current.set(clip.id, controller);

      // Optimistically enqueue the job (validates id + https url, fails closed),
      // then flip it to `downloading` so the bar appears immediately.
      enqueueDownload({ projectId, clip });
      setJobStatus(clip.id, "downloading");

      try {
        await downloadWithProgress(clip.uriForExport, toFilename(clip.title, position), {
          signal: controller.signal,
          onProgress: ({ loaded, total }) => setJobProgress(clip.id, loaded, total),
          // Bound retries to the shared budget; the download engine re-validates
          // the URL allowlist on EVERY attempt (we never weaken that). [V2]
          maxAttempts: DEFAULT_MAX_ATTEMPTS,
          // Fires at the start of each (1-based) attempt. Record it, and surface a
          // re-attempt as `retrying` so the row shows "Retrying…". The first byte
          // of the new attempt flips it back to `downloading` (setJobProgress).
          onAttempt: (attempt, maxAttempts) => {
            setJobAttempt(clip.id, attempt, maxAttempts);
            if (attempt > 1) setJobStatus(clip.id, "retrying");
          },
        });
        setJobStatus(clip.id, "done");
      } catch (cause) {
        // Cancellation is a normal outcome, not an error row. Drop the job so the
        // clip snaps back to its idle "Ready to download" state. (Leaving a
        // "queued" row made the clip render with a spinner + pulsing bar + Cancel
        // X — visually identical to an active download, so Cancel looked like it
        // "did nothing" even though the stream had already stopped.)
        if (cause instanceof DownloadError && cause.kind === "aborted") {
          removeJob(clip.id);
        } else {
          const message =
            cause instanceof DownloadError || cause instanceof AppError
              ? cause.message
              : "Something went wrong while downloading. Please try again.";
          setJobStatus(clip.id, "error", message);
        }
      } finally {
        controllers.current.delete(clip.id);
      }
    },
    [projectId],
  );

  const cancelClip = useCallback((clipId: string) => {
    controllers.current.get(clipId)?.abort();
  }, []);

  // The run is held in `bulkRunRef` so a re-render can't start a second loop; a
  // `cancelled` flag lets "Cancel all" both abort the in-flight clip and stop
  // the loop. `bulkActive`/`bulkStarted` are React state only for the UI.
  const bulkRunRef = useRef<{ cancelled: boolean } | null>(null);
  const [bulkActive, setBulkActive] = useState(false);
  const [bulkStarted, setBulkStarted] = useState(false);

  const startBulk = useCallback(async () => {
    // Guard: never start a second run while one is in flight.
    if (bulkRunRef.current || !clips || clips.length === 0) return;

    const run = { cancelled: false };
    bulkRunRef.current = run;
    setBulkActive(true);
    setBulkStarted(true);

    try {
      for (const [index, clip] of clips.entries()) {
        // Stop cleanly the moment the user cancels — don't start the next clip.
        if (run.cancelled) break;
        // RESUME / SKIP-DONE: never re-download a clip that already succeeded.
        // The live job row is the durable done-vs-pending signal, so a re-run
        // (or a run started after a partial batch) continues from the first
        // not-`done` clip instead of restarting at clips[0]. Reading the
        // collection directly avoids a render-loop dependency on `jobs`.
        if (downloadJobsCollection.get(clip.id)?.status === "done") continue;
        try {
          // Process strictly one at a time. Sequential is the REQUIREMENT here
          // (and `downloadClip` buffers a whole mp4 in memory) — `Promise.all`
          // would run every download at once, defeating the design. These jobs
          // are intentionally serialized, not the "independent ops" the lint
          // heuristic targets.
          // react-doctor-disable-next-line react-doctor/async-await-in-loop
          await downloadClip(clip, index + 1);
        } catch (cause) {
          // Defensive: `downloadClip` already converts failures into an error
          // row, but if anything escaped, record it and CONTINUE the batch.
          const message =
            cause instanceof DownloadError || cause instanceof AppError
              ? cause.message
              : "Something went wrong while downloading. Please try again.";
          setJobStatus(clip.id, "error", message);
        }
      }
    } finally {
      // Only the active run may clear itself.
      if (bulkRunRef.current === run) {
        bulkRunRef.current = null;
        setBulkActive(false);
      }
    }
  }, [clips, downloadClip]);

  const cancelBulk = useCallback(() => {
    const run = bulkRunRef.current;
    if (!run) return;
    run.cancelled = true;
    // Abort whatever clip is mid-flight; `downloadClip` treats an aborted clip
    // as a normal outcome (resets it to queued), so the loop unwinds cleanly.
    for (const controller of controllers.current.values()) controller.abort();
  }, []);

  // Prune finished/errored job rows and reset the bar to idle — only once a run
  // has settled (the bar hides Clear while running, but guard anyway).
  const clearBulk = useCallback(() => {
    if (bulkRunRef.current) return;
    clearFinishedJobs();
    setBulkStarted(false);
  }, []);

  return {
    downloadClip,
    cancelClip,
    startBulk,
    cancelBulk,
    clearBulk,
    bulkActive,
    bulkStarted,
  };
}

function ProjectView() {
  const { projectId } = Route.useParams();
  const validProjectId = PROJECT_ID_PATTERN.test(projectId);

  // ── Server state: this project's clips ────────────────────────────────────
  const {
    data: clips,
    isPending,
    isError,
    error,
    refetch,
    isFetching,
  } = useQuery({
    ...clipsByProjectQueryOptions(projectId),
    // Don't fire a request for an id the API would reject anyway.
    enabled: validProjectId,
  });

  // ── Local-first state: live download jobs for THIS project ────────────────
  // Keyed by composite clip id (`projectId.clipId`) so each clip maps to one row.
  const { data: jobs } = useLiveQuery(
    (q) =>
      q.from({ job: downloadJobsCollection }).where(({ job }) => eq(job.projectId, projectId)),
    [projectId],
  );

  const jobsById = useMemo(() => {
    const map = new Map<string, DownloadJob>();
    for (const job of jobs ?? []) map.set(job.id, job);
    return map;
  }, [jobs]);

  // Per-clip + bulk download controllers (extracted to keep this view focused).
  const { downloadClip, cancelClip, startBulk, cancelBulk, clearBulk, bulkActive, bulkStarted } =
    useClipDownloads(projectId, clips);

  // An invalid id can't map to a real Opus project — show a not-found affordance
  // rather than firing a doomed request.
  if (!validProjectId) {
    return (
      <section className="py-12 text-center">
        <p className="font-display text-lg font-semibold text-ink">Project not found</p>
        <p className="mt-1 font-mono text-xs text-muted">
          It may have been renamed, removed, or the link is invalid.
        </p>
        <Link
          to="/"
          className="mt-6 inline-flex min-h-[2.75rem] items-center gap-1.5 rounded-md px-1 text-sm font-medium text-accent outline-none hover:text-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          <ArrowLeft className="size-4" strokeWidth={2.25} aria-hidden="true" /> All projects
        </Link>
      </section>
    );
  }

  const errorMessage =
    error instanceof AppError || error instanceof Error
      ? error.message
      : "Something went wrong loading clips. Please try again.";

  // A missing/invalid key is fixed in Settings, not by retrying the request.
  const isAuthError = error instanceof AppError && error.kind === "auth";

  return (
    <section>
      <Link
        to="/"
        className="-ml-1 inline-flex min-h-[2.75rem] items-center gap-1.5 rounded-md px-1 py-0.5 font-mono text-xs text-muted outline-none transition-colors duration-[120ms] ease-out hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent motion-reduce:transition-none"
      >
        <ArrowLeft className="size-3.5" strokeWidth={2.25} aria-hidden="true" /> Projects
      </Link>

      <header className="mt-3">
        <h1 className="font-display text-2xl font-semibold leading-tight tracking-tight text-ink [overflow-wrap:anywhere]">
          {projectId}
        </h1>
        <p className="mt-1.5 font-mono text-xs text-muted tabular-nums">
          {isPending ? (
            "Loading clips…"
          ) : isError ? (
            "Couldn’t load clips"
          ) : (
            <>
              {clips.length} {clips.length === 1 ? "clip" : "clips"}
            </>
          )}
        </p>
      </header>

      <div className="mt-6">
        {isPending ? (
          // ── Loading: skeleton rows keep the layout stable (no CLS) ──────────
          <ul className="flex flex-col">
            {[0, 1, 2, 3].map((row) => (
              <li key={row} className="border-b border-line py-3.5 last:border-0" aria-hidden="true">
                <div className="flex items-center gap-3">
                  <span className="h-3 w-6 shrink-0 rounded bg-surface-2" />
                  <div className="min-w-0 flex-1">
                    <span className="block h-3.5 w-3/4 rounded bg-surface-2" />
                    <span className="mt-2 block h-2.5 w-1/3 rounded bg-surface-2" />
                  </div>
                  <span className="size-11 shrink-0 rounded-md bg-surface-2" />
                </div>
              </li>
            ))}
            <li>
              <output aria-live="polite" className="sr-only">
                Loading clips…
              </output>
            </li>
          </ul>
        ) : isError ? (
          // ── Error: typed, user-safe message + retry ─────────────────────────
          <div role="alert" className="rounded-md border border-line bg-surface px-4 py-8 text-center">
            <TriangleAlert
              className="mx-auto size-6 text-ink-soft"
              strokeWidth={2}
              aria-hidden="true"
            />
            <p className="mt-3 font-display text-[0.9375rem] font-medium text-ink">
              {isAuthError ? "API key needed" : "Couldn’t load clips"}
            </p>
            <p className="mx-auto mt-1 max-w-[24rem] font-mono text-xs leading-relaxed text-muted">
              {errorMessage}
            </p>
            {isAuthError ? (
              <Link
                to="/settings"
                className="mt-5 inline-flex min-h-[2.75rem] items-center justify-center gap-2 rounded-md bg-accent px-4 py-2.5 text-sm font-medium text-on-accent outline-none transition-colors duration-[120ms] ease-out hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent active:translate-y-px motion-reduce:transition-none motion-reduce:active:translate-y-0"
              >
                <KeyRound className="size-4" strokeWidth={2.25} aria-hidden="true" />
                Open Settings
              </Link>
            ) : (
              <button
                type="button"
                onClick={() => void refetch()}
                disabled={isFetching}
                className={cn(
                  "mt-5 inline-flex min-h-[2.75rem] items-center justify-center gap-2 rounded-md border border-line-strong bg-paper px-4 py-2.5 text-sm font-medium text-ink outline-none transition-colors duration-[120ms] ease-out",
                  "hover:border-accent hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
                  "active:translate-y-px motion-reduce:transition-none motion-reduce:active:translate-y-0",
                  "disabled:cursor-not-allowed disabled:opacity-40 disabled:active:translate-y-0",
                )}
              >
                <RefreshCw
                  className={cn("size-4", isFetching && "animate-spin")}
                  strokeWidth={2.25}
                  aria-hidden="true"
                />
                {isFetching ? "Retrying…" : "Try again"}
              </button>
            )}
          </div>
        ) : clips.length === 0 ? (
          // ── Empty: project loaded but has no exportable clips ───────────────
          <div className="rounded-md border border-line bg-surface px-4 py-10 text-center">
            <FileVideo className="mx-auto size-6 text-muted" strokeWidth={2} aria-hidden="true" />
            <p className="mt-3 font-display text-[0.9375rem] font-medium text-ink">No clips yet</p>
            <p className="mx-auto mt-1 max-w-[24rem] font-mono text-xs leading-relaxed text-muted">
              This project has no exportable clips. They’ll appear here once Opus finishes
              processing.
            </p>
          </div>
        ) : (
          // ── Success: real clips with per-clip download + progress ───────────
          <>
            <ul className="flex flex-col">
              {clips.map((clip, index) => (
                <ClipCard
                  key={clip.id}
                  clip={clip}
                  index={index}
                  view={toView(jobsById.get(clip.id))}
                  onDownload={() => void downloadClip(clip, index + 1)}
                  onCancel={() => cancelClip(clip.id)}
                />
              ))}
            </ul>

            {/* One-click bulk download + REAL aggregate progress. Sticky so it
                stays reachable while scrolling a long clip list; the bar derives
                its counts/percent/phase from the same live jobs. */}
            <BulkDownloadBar
              clips={clips}
              jobsById={jobsById}
              active={bulkActive}
              started={bulkStarted}
              onStart={() => void startBulk()}
              onCancel={cancelBulk}
              onClear={clearBulk}
            />
          </>
        )}
      </div>
    </section>
  );
}
