import {
  createCollection,
  createOptimisticAction,
  localStorageCollectionOptions,
} from "@tanstack/react-db";
import { z } from "zod";

import type { Clip } from "./schemas";

// ─────────────────────────────────────────────────────────────────────────
// Local-first store (TanStack DB · @tanstack/react-db).
//
// The Opus API has NO list-projects endpoint, so the app must REMEMBER which
// project IDs the user has added. We also need a download queue for per-clip
// and bulk progress. Both live in `localStorage`-backed TanStack DB
// collections — there is no server to sync to, so localStorage IS the source
// of truth (`localStorageCollectionOptions` persists every mutation and syncs
// across tabs via `storage` events).
//
// Data-protection posture [ASVS V14.3.1 · V14.2.2]:
//   • Only NON-SENSITIVE clip metadata is cached (id/title/duration/export URL).
//     The bearer token never reaches the browser — opus-api.ts always talks to
//     the same-origin proxy, so there is nothing secret to leak here.
//   • Every key is namespaced under `opus-downloader:*` so retention/cleanup is
//     unambiguous and a user can wipe state by clearing those keys.
//   • Both collections are size-bounded (see MAX_PROJECTS / MAX_JOBS) and prune
//     oldest-first, so the ~5-10 MB localStorage budget can never be exhausted.
//   • Inputs are Zod-validated and fail closed (V2): a malformed projectId or a
//     clip without an https export URL is rejected before it touches storage.
// ─────────────────────────────────────────────────────────────────────────

/** Shared key prefix so all app state is discoverable + clearable as a group. */
const STORAGE_NAMESPACE = "opus-downloader";

/** Cap the project registry so the cache stays bounded. [ASVS V14.2.2] */
const MAX_PROJECTS = 100;
/** Cap the download queue; finished/old jobs are pruned past this. */
const MAX_JOBS = 200;

// ── Validation schemas (trust boundary for everything entering storage) ──────

/**
 * A project id is an opaque Opus identifier. We allow a conservative,
 * URL-safe charset (it also flows into the `/project/$projectId` route) and a
 * sane length bound — anything else is rejected so malformed ids never reach
 * storage or the API. [ASVS V2 — validate + fail closed]
 */
const PROJECT_ID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;
const projectIdSchema = z
  .string()
  .trim()
  .regex(PROJECT_ID_PATTERN, "Invalid project id");

/**
 * Registry entry: the bare facts needed to re-discover a project and render it
 * in the projects list. `title`/`clipCount` are optional cached metadata,
 * filled in once the clips have loaded. No sensitive data.
 *
 * NOTE: the schema is intentionally flat with no type-narrowing transforms so
 * that `TInput` is a superset of `TOutput` — a requirement for the `update()`
 * draft proxy in TanStack DB.
 */
const projectRecordSchema = z.object({
  projectId: projectIdSchema,
  addedAt: z.number().int().nonnegative(),
  title: z.string().max(300).optional(),
  clipCount: z.number().int().nonnegative().optional(),
});
export type ProjectRecord = z.infer<typeof projectRecordSchema>;

/**
 * Lifecycle of a single clip download.
 *   • queued      — waiting in the queue, not yet started.
 *   • downloading — bytes are actively transferring.
 *   • retrying    — a transient failure occurred; the next attempt is pending.
 *                   Distinct from `downloading` so the UI can show "Retrying…"
 *                   and from `error` so the orchestrator knows it isn't terminal.
 *   • done        — finished successfully (durable: a re-run skips these).
 *   • error       — failed terminally (all attempts exhausted).
 */
export const downloadStatuses = [
  "queued",
  "downloading",
  "retrying",
  "done",
  "error",
] as const;
export type DownloadStatus = (typeof downloadStatuses)[number];

/** Default attempt budget for a fresh job (1 initial try + 2 retries). */
export const DEFAULT_MAX_ATTEMPTS = 3;

/**
 * A per-clip download job. `id` is the clip's composite `projectId.clipId` so a
 * clip maps to exactly one job. `loaded`/`total` drive progress UI (bytes).
 *
 * Attempt/retry/resume model:
 *   • `attempt`     — how many tries have started (0 before the first try).
 *   • `maxAttempts` — attempt budget; when `attempt >= maxAttempts` a failure is
 *                     terminal (`error`) rather than `retrying`.
 *   • `lastError`   — sanitized, human-readable reason for the most recent
 *                     failure (NEVER a URL with a token or a stack trace —
 *                     fail-secure [ASVS V16]). Cleared on success.
 *   • `status === "done"` is the durable done-vs-pending signal a re-run uses to
 *     skip already-finished clips.
 */
const downloadJobSchema = z.object({
  id: z.string().min(1),
  projectId: projectIdSchema,
  clipId: z.string().min(1),
  title: z.string(),
  // The downloadable mp4. Must be https — mirrors the API trust boundary so a
  // tampered/downgraded link can never be queued. [ASVS V12]
  uriForExport: z
    .string()
    .trim()
    .url()
    .refine((v) => v.toLowerCase().startsWith("https://"), {
      message: "URL must use https",
    }),
  status: z.enum(downloadStatuses),
  loaded: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
  // Retry bookkeeping. `attempt` starts at 0 (no try yet); `maxAttempts` bounds
  // the retry loop the download orchestrator runs.
  //
  // `.default()` is load-bearing for backward compatibility: jobs persisted to
  // localStorage BEFORE these fields existed hydrate without them, and TanStack
  // DB re-validates the *merged* row on the next `update()` — without defaults
  // that validation would throw on stale rows and break the next progress tick.
  // Defaults backfill them instead (fail-safe). It keeps `TInput` a superset of
  // `TOutput` (these become optional on insert, required when read), which the
  // collection's `update()` draft proxy requires.
  attempt: z.number().int().nonnegative().default(0),
  maxAttempts: z.number().int().positive().default(DEFAULT_MAX_ATTEMPTS),
  error: z.string().optional(),
  // Sanitized last-failure reason for display/resume. No URLs, no stack traces.
  lastError: z.string().max(300).optional(),
});
export type DownloadJob = z.infer<typeof downloadJobSchema>;

// ── Collections ──────────────────────────────────────────────────────────────

/**
 * Registry of user-added projects, persisted to `localStorage`.
 *
 * The `onInsert`/`onUpdate`/`onDelete` handlers persist *direct* mutations
 * (those not wrapped in an optimistic action) by accepting them into storage.
 * Optimistic actions create an ambient transaction and persist via their own
 * `mutationFn`, so these handlers don't double-fire for them.
 */
export const projectsCollection = createCollection(
  localStorageCollectionOptions({
    id: "opus-projects",
    storageKey: `${STORAGE_NAMESPACE}:projects`,
    getKey: (item) => item.projectId,
    schema: projectRecordSchema,
    onInsert: async ({ transaction, collection }) => {
      collection.utils.acceptMutations(transaction);
    },
    onUpdate: async ({ transaction, collection }) => {
      collection.utils.acceptMutations(transaction);
    },
    onDelete: async ({ transaction, collection }) => {
      collection.utils.acceptMutations(transaction);
    },
  }),
);

/**
 * Per-clip download jobs, persisted to `localStorage`. The download controller
 * (lib/download.ts) reads/updates these for per-clip + bulk progress.
 */
export const downloadJobsCollection = createCollection(
  localStorageCollectionOptions({
    id: "opus-download-jobs",
    storageKey: `${STORAGE_NAMESPACE}:download-jobs`,
    getKey: (item) => item.id,
    schema: downloadJobSchema,
    onInsert: async ({ transaction, collection }) => {
      collection.utils.acceptMutations(transaction);
    },
    onUpdate: async ({ transaction, collection }) => {
      collection.utils.acceptMutations(transaction);
    },
    onDelete: async ({ transaction, collection }) => {
      collection.utils.acceptMutations(transaction);
    },
  }),
);

// ── Bounded-cache pruning ────────────────────────────────────────────────────

/**
 * Drop the oldest registry entries past {@link MAX_PROJECTS}. Runs inside the
 * caller's ambient transaction so the prune persists atomically with the add.
 */
function pruneProjects(): void {
  const all = projectsCollection.toArray;
  if (all.length <= MAX_PROJECTS) return;
  const overflow = all
    .toSorted((a, b) => a.addedAt - b.addedAt)
    .slice(0, all.length - MAX_PROJECTS);
  for (const record of overflow) projectsCollection.delete(record.projectId);
}

/**
 * Keep the download queue bounded. Prefer evicting finished/errored jobs (their
 * metadata is no longer useful), oldest first, then any remaining overflow.
 */
function pruneDownloadJobs(): void {
  const all = downloadJobsCollection.toArray;
  if (all.length <= MAX_JOBS) return;

  const removable = all
    .filter((j) => j.status === "done" || j.status === "error")
    .slice(0, all.length - MAX_JOBS);
  for (const job of removable) downloadJobsCollection.delete(job.id);

  // If finished jobs weren't enough (a huge in-flight batch), trim the rest.
  const stillOver = downloadJobsCollection.toArray.length - MAX_JOBS;
  if (stillOver > 0) {
    const extra = downloadJobsCollection.toArray.slice(0, stillOver);
    for (const job of extra) downloadJobsCollection.delete(job.id);
  }
}

// ── Optimistic actions (user intents) ────────────────────────────────────────

/** Variables for {@link addProject}. */
export type AddProjectInput = {
  projectId: string;
  title?: string;
  clipCount?: number;
};

/**
 * Add (or refresh the cached metadata of) a project in the registry.
 *
 * Optimistic: the row appears instantly via `onMutate`; `mutationFn` then
 * accepts the mutation into `localStorage`. If validation/persistence throws,
 * TanStack DB rolls the optimistic row back automatically.
 *
 * `projectId` is validated up front — a malformed id throws synchronously
 * before any optimistic state is applied (fail closed). [ASVS V2]
 */
export const addProject = createOptimisticAction<AddProjectInput>({
  onMutate: ({ projectId, title, clipCount }) => {
    const id = projectIdSchema.parse(projectId);
    const existing = projectsCollection.get(id);
    if (existing) {
      // Refresh cached metadata in place; keep the original addedAt.
      projectsCollection.update(id, (draft) => {
        if (title !== undefined) draft.title = title;
        if (clipCount !== undefined) draft.clipCount = clipCount;
      });
      return;
    }
    projectsCollection.insert({
      projectId: id,
      addedAt: Date.now(),
      title,
      clipCount,
    });
    pruneProjects();
  },
  mutationFn: async (_vars, { transaction }) => {
    projectsCollection.utils.acceptMutations(transaction);
  },
});

/**
 * Remove a project from the registry. Validates the id first; a no-op if the
 * project isn't present.
 */
export const removeProject = createOptimisticAction<string>({
  onMutate: (projectId) => {
    const id = projectIdSchema.parse(projectId);
    if (projectsCollection.get(id)) projectsCollection.delete(id);
  },
  mutationFn: async (_vars, { transaction }) => {
    projectsCollection.utils.acceptMutations(transaction);
  },
});

/** Variables for {@link enqueueDownload}: a clip plus the project it belongs to. */
export type EnqueueDownloadInput = {
  projectId: string;
  clip: Clip;
};

/**
 * Queue a clip for download (status `queued`). Idempotent: re-enqueuing an
 * existing job that isn't actively downloading resets it to `queued` so a
 * failed download can be retried. The clip's `uriForExport` is re-validated as
 * https here even though the API already guaranteed it — defense in depth, and
 * the queue is independently persisted. [ASVS V2 · V12]
 */
export const enqueueDownload = createOptimisticAction<EnqueueDownloadInput>({
  onMutate: ({ projectId, clip }) => {
    const pid = projectIdSchema.parse(projectId);
    const candidate: DownloadJob = {
      id: clip.id,
      projectId: pid,
      // Composite id is `projectId.clipId`; fall back to the whole id.
      clipId: clip.id.includes(".") ? clip.id.slice(clip.id.indexOf(".") + 1) : clip.id,
      title: clip.title,
      uriForExport: clip.uriForExport,
      status: "queued",
      loaded: 0,
      total: 0,
      attempt: 0,
      maxAttempts: DEFAULT_MAX_ATTEMPTS,
    };
    // Validate the full job; throwing here rolls back / blocks the enqueue.
    const job = downloadJobSchema.parse(candidate);

    const existing = downloadJobsCollection.get(job.id);
    if (existing) {
      if (existing.status === "downloading" || existing.status === "retrying") {
        return; // don't disturb a job that's mid-flight or about to retry
      }
      downloadJobsCollection.update(job.id, (draft) => {
        draft.status = "queued";
        draft.loaded = 0;
        draft.total = 0;
        draft.error = undefined;
        // Re-queuing is a fresh download intent: reset the attempt budget.
        draft.attempt = 0;
        draft.maxAttempts = job.maxAttempts;
        draft.lastError = undefined;
        draft.title = job.title;
        draft.uriForExport = job.uriForExport;
      });
      return;
    }
    downloadJobsCollection.insert(job);
    pruneDownloadJobs();
  },
  mutationFn: async (_vars, { transaction }) => {
    downloadJobsCollection.utils.acceptMutations(transaction);
  },
});

// ── Direct progress/status updaters (used by the download controller) ────────
//
// These are high-frequency (progress ticks fire many times per download), so
// they use direct collection mutations rather than constructing an optimistic
// action each call. The collection's own `onUpdate` handler persists each
// change to `localStorage` via `acceptMutations`.

/**
 * Record byte progress for an in-flight job. No-op if the job is gone.
 *
 * Passing `loaded: 0` is the supported way to reset progress at the start of a
 * retry: `loaded` is clamped to 0 while `total` is preserved (pass the known
 * size again), so the aggregate "% across all jobs" never double-counts a
 * restarted clip. A `queued` or `retrying` job flips to `downloading` here —
 * the first progress tick is what marks a retry as actively transferring.
 */
export function setJobProgress(id: string, loaded: number, total: number): void {
  if (!downloadJobsCollection.get(id)) return;
  downloadJobsCollection.update(id, (draft) => {
    draft.loaded = Math.max(0, Math.floor(loaded));
    draft.total = Math.max(0, Math.floor(total));
    if (draft.status === "queued" || draft.status === "retrying") {
      draft.status = "downloading";
    }
  });
}

/**
 * Transition a job's status.
 *
 * `error` carries a sanitized failure reason and is stored on BOTH the
 * terminal `"error"` status and the transient `"retrying"` status (so the UI
 * can surface why the last attempt failed); on `error` it is also mirrored into
 * the durable `lastError` field for resume. Any success-path status
 * (`queued`/`downloading`/`done`) clears both `error` and `lastError`. The
 * caller is responsible for passing only sanitized text — no URLs/tokens, no
 * stack traces [ASVS V16]; the schema additionally caps `lastError` length.
 */
export function setJobStatus(id: string, status: DownloadStatus, error?: string): void {
  if (!downloadJobsCollection.get(id)) return;
  downloadJobsCollection.update(id, (draft) => {
    draft.status = status;
    if (status === "error") {
      draft.error = error;
      // Persist the reason for a future resume/display. Truncate defensively to
      // stay within the schema bound even if an over-long string slips through.
      draft.lastError = error?.slice(0, 300);
    } else if (status === "retrying") {
      // Transient: keep the reason visible but don't mark it terminal.
      draft.error = error;
      draft.lastError = error?.slice(0, 300);
    } else {
      // queued / downloading / done — a clean (re)start or success.
      draft.error = undefined;
      draft.lastError = undefined;
    }
  });
}

/**
 * Record the current attempt counter and (optionally) refresh the attempt
 * budget for a job — called by the download orchestrator as it begins each try.
 * Both values are clamped to the schema's invariants (`attempt >= 0`,
 * `maxAttempts >= 1`). Status is left untouched: the orchestrator drives status
 * via {@link setJobStatus} (`retrying` between tries) and {@link setJobProgress}
 * (which flips to `downloading` on the first byte). No-op if the job is gone.
 */
export function setJobAttempt(
  id: string,
  attempt: number,
  maxAttempts: number = DEFAULT_MAX_ATTEMPTS,
): void {
  if (!downloadJobsCollection.get(id)) return;
  downloadJobsCollection.update(id, (draft) => {
    draft.attempt = Math.max(0, Math.floor(attempt));
    draft.maxAttempts = Math.max(1, Math.floor(maxAttempts));
  });
}

/** Remove a single job from the queue (e.g. user dismisses a finished row). */
export function removeJob(id: string): void {
  if (downloadJobsCollection.get(id)) downloadJobsCollection.delete(id);
}

/** Clear all finished + errored jobs from the queue. */
export function clearFinishedJobs(): void {
  for (const job of downloadJobsCollection.toArray) {
    if (job.status === "done" || job.status === "error") {
      downloadJobsCollection.delete(job.id);
    }
  }
}
