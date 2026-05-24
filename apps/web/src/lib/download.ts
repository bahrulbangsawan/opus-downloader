// ─────────────────────────────────────────────────────────────────────────
// Client-side download engine — NO backend.
//
// `downloadWithProgress` streams a clip's mp4 with fetch + a ReadableStream
// reader, reporting real byte progress as chunks arrive, then assembles a Blob
// and triggers a browser save under a sanitized filename. Cancellation flows
// through a caller-supplied AbortSignal so the bulk controller can stop a batch.
//
// Security posture (client-only, so the threat is a tampered/hostile URL):
//  - Every URL is validated against an HTTPS host allowlist before any fetch or
//    save. Non-TLS or off-allowlist URLs throw a typed DownloadError and are
//    never handed to the network or to <a download>. [ASVS V12 · V5.4.1-2]
//  - Filenames are sanitized to neutralize path traversal (`/`, `\`, `..`,
//    control chars, leading dots) and forced to a safe `.mp4`. The saved name
//    can never escape the browser's downloads directory. [ASVS V1.3 · V5.4.3/8]
//  - Errors are generic and carry no URL, header, or response body — nothing
//    sensitive is surfaced or logged. [ASVS V16.5]
// ─────────────────────────────────────────────────────────────────────────

/**
 * Allowlisted host suffixes for downloadable clip URLs. A URL is accepted only
 * when it is `https:` AND its hostname exactly equals, or is a subdomain of,
 * one of these entries. Anything else is rejected before we fetch or save.
 *
 *  - `opus.pro`               — Opus app + `api.opus.pro` (and other subdomains)
 *  - `storage.googleapis.com` — Google Cloud Storage where the mp4s are hosted
 *  - `googleusercontent.com`  — GCS/Google media delivery subdomains
 */
const ALLOWED_HOST_SUFFIXES = [
  "opus.pro",
  "storage.googleapis.com",
  "googleusercontent.com",
] as const;

/** Discriminated failure kinds. `message` is always safe to show a user. */
export type DownloadErrorKind =
  | "invalid_url" // not https: or host not on the allowlist (fail closed)
  | "network" // fetch never completed (offline, DNS, CORS, missing body)
  | "aborted" // cancelled via the caller's AbortSignal
  | "unknown";

/** Generic, user-safe copy per kind. Deliberately free of any URL/host detail. */
const USER_MESSAGE: Record<DownloadErrorKind, string> = {
  invalid_url: "This download link isn't allowed.",
  network: "Couldn't download the clip. Check your connection and try again.",
  aborted: "Download cancelled.",
  unknown: "Something went wrong while downloading. Please try again.",
};

/**
 * Typed download error. Like {@link AppError} in `opus-api.ts`, the `message`
 * is user-safe and any technical context stays in non-enumerable `cause`, never
 * in the thrown message. [ASVS V16.5.3]
 */
export class DownloadError extends Error {
  readonly kind: DownloadErrorKind;

  constructor(kind: DownloadErrorKind, options?: { cause?: unknown }) {
    super(USER_MESSAGE[kind]);
    this.name = "DownloadError";
    this.kind = kind;
    if (options?.cause !== undefined) this.cause = options.cause;
  }
}

/** Progress for a single download. `total` is 0 when the size is unknown. */
export type DownloadProgress = {
  /** Bytes received so far. */
  loaded: number;
  /** Total bytes from `Content-Length`, or 0 when the server didn't send it. */
  total: number;
  /**
   * Convenience flag for the UI: `true` when `total` is unknown, so callers can
   * render an indeterminate bar instead of dividing by zero.
   */
  indeterminate: boolean;
};

export type DownloadOptions = {
  /** Called as bytes arrive and once more at completion (loaded === total). */
  onProgress?: (progress: DownloadProgress) => void;
  /** Abort the streamed download (AbortController-friendly). */
  signal?: AbortSignal;
  /**
   * Maximum number of attempts (the initial try plus retries) for a transient
   * failure. Clamped to a validated `1..MAX_ATTEMPTS_CEILING` range; defaults
   * to {@link DEFAULT_MAX_ATTEMPTS}. A failing host is retried with exponential
   * backoff + jitter, never hammered indefinitely. [ASVS V2 — bounded range]
   */
  maxAttempts?: number;
  /**
   * Called at the start of every attempt, with a 1-based `attempt` number and
   * the resolved `maxAttempts`. Lets the UI surface "Retrying (2/3)…" without
   * the download primitive owning any retry copy.
   */
  onAttempt?: (attempt: number, maxAttempts: number) => void;
};

/**
 * Validate a candidate download URL and return its parsed form. Throws a typed
 * {@link DownloadError} (`invalid_url`) for anything that isn't an `https:` URL
 * on the host allowlist. The error message intentionally omits the URL.
 * [ASVS V12.2.1 — HTTPS only · V5.4.1 — server-trusted targets]
 */
function assertAllowedUrl(url: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch (cause) {
    throw new DownloadError("invalid_url", { cause });
  }

  // Exact protocol match — `https:` only. Rejects http:, blob:, data:, etc.
  if (parsed.protocol !== "https:") {
    throw new DownloadError("invalid_url");
  }

  const host = parsed.hostname.toLowerCase();
  const allowed = ALLOWED_HOST_SUFFIXES.some(
    (suffix) => host === suffix || host.endsWith(`.${suffix}`),
  );
  if (!allowed) {
    throw new DownloadError("invalid_url");
  }

  return parsed;
}

/** Default number of attempts (initial try + retries) for a transient failure. */
const DEFAULT_MAX_ATTEMPTS = 3;
/** Hard upper bound so a caller can never request an unbounded retry storm. */
const MAX_ATTEMPTS_CEILING = 5;
/** Base backoff delay; attempt n waits ~BASE * 2^(n-1) plus jitter. */
const BACKOFF_BASE_MS = 500;
/** Random jitter (0..this) added to each backoff to de-correlate retries. */
const BACKOFF_JITTER_MS = 250;

/**
 * Clamp a caller-supplied attempt count to a validated `1..ceiling` integer,
 * defaulting when it's absent or not a finite number. Failing closed to a
 * bounded range keeps a malformed option from disabling the retry ceiling.
 * [ASVS V2 — validate and bound a numeric range]
 */
function resolveMaxAttempts(requested: number | undefined): number {
  if (requested === undefined || !Number.isFinite(requested)) {
    return DEFAULT_MAX_ATTEMPTS;
  }
  const floored = Math.floor(requested);
  if (floored < 1) return 1;
  if (floored > MAX_ATTEMPTS_CEILING) return MAX_ATTEMPTS_CEILING;
  return floored;
}

/** Backoff for the wait *before* attempt `n` (n is 1-based; n=1 ⇒ no wait). */
function backoffDelayMs(nextAttempt: number): number {
  if (nextAttempt <= 1) return 0;
  const exponential = BACKOFF_BASE_MS * 2 ** (nextAttempt - 2);
  return exponential + Math.random() * BACKOFF_JITTER_MS;
}

/** Maximum length for the slug portion of a generated filename. */
const MAX_SLUG_LENGTH = 60;

/**
 * Build a safe `.mp4` filename from an (untrusted) clip title, optionally
 * prefixed with the clip's 1-based position in the list as `NN.<slug>.mp4`
 * (e.g. `01.my-clip.mp4`). The prefix mirrors the number shown beside each clip
 * in `clip-card.tsx` and is zero-padded to two digits so a folder of downloads
 * sorts in list order rather than lexically (…09, 10, 11 — not 1, 10, 11, 2).
 *
 * Hardened against path traversal and header/filename injection:
 *  - strips path separators (`/`, `\`) and collapses `..` sequences
 *  - removes ASCII control characters (incl. NUL, CR, LF) and reserved chars
 *  - drops leading dots so the name can't become hidden or `..`
 *  - caps length and always appends a single `.mp4` extension
 *
 * The `[^\w\s-]` allowlist keeps only word chars, whitespace, and hyphens, so
 * separators, dots, quotes, and control chars are removed from the title by
 * construction. The numeric prefix is a controlled integer (never user text),
 * so it can introduce neither a separator nor a second extension — the only
 * dots in the result are the prefix/slug separator and the trailing `.mp4`, and
 * the name can never escape the downloads directory. [ASVS V1.3 · V5.4.3/8]
 */
export function toFilename(title: string, position?: number): string {
  const slug = title
    .normalize("NFKD")
    // Decompose accents to ASCII, then keep only word chars, spaces, hyphens.
    // This implicitly removes `/`, `\`, `.`, control chars, and quotes.
    .replace(/[^\w\s-]/g, "")
    // Any run of separators/underscores → a single hyphen.
    .replace(/[\s_]+/g, "-")
    // Defense in depth: drop any dot runs that somehow survived (none should).
    .replace(/\.+/g, "")
    // Trim leading/trailing hyphens so we never start with a dot-like char.
    .replace(/^-+|-+$/g, "")
    .toLowerCase()
    .slice(0, MAX_SLUG_LENGTH)
    // Re-trim in case the slice left a trailing hyphen.
    .replace(/-+$/g, "");

  const name = slug || "clip";

  // Prefix the (1-based) list position when given, zero-padded to two digits so
  // downloads sort in list order. Guarded to a positive integer; anything else
  // falls back to the unprefixed name.
  if (position !== undefined && Number.isInteger(position) && position > 0) {
    return `${String(position).padStart(2, "0")}.${name}.mp4`;
  }

  return `${name}.mp4`;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Sleep for `ms`, but settle early as an abort if `signal` fires during the
 * wait. Resolves on timeout; rejects with a `DownloadError("aborted")` the
 * instant the signal aborts (including if it is already aborted on entry), so a
 * cancelled batch never sits idle through a backoff delay. The timer and the
 * abort listener are always cleared, leaving no dangling handlers.
 */
function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new DownloadError("aborted"));
  }
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DownloadError("aborted"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

// Sanitization patterns for the literal `download` attribute value. The control
// class is built from char codes so the source carries no literal control bytes
// — the C0 range (0x00-0x1F) and DEL (0x7F) are stripped deterministically.
const PATH_SEPARATORS = /[/\\]/g;
const CONTROL_CHARS = new RegExp(
  `[${String.fromCharCode(0)}-${String.fromCharCode(31)}${String.fromCharCode(127)}]`,
  "g",
);
const LEADING_DOTS = /^\.+/;

/**
 * Last-line sanitization for the value placed in the `download` attribute:
 * strip path separators, control chars (incl. NUL/CR/LF and DEL), and leading
 * dots regardless of source, so the saved name can neither traverse nor hide.
 */
function sanitizeDownloadAttr(name: string): string {
  const cleaned = name
    .replace(PATH_SEPARATORS, "")
    .replace(CONTROL_CHARS, "")
    .replace(LEADING_DOTS, "");
  return cleaned || "clip.mp4";
}

/**
 * Hand a Blob to the browser as a download under `filename`, then revoke the
 * object URL on the next tick (after the click has been dispatched). The
 * filename is re-sanitized here so this is safe even if a raw string reaches it.
 */
function saveBlob(blob: Blob, filename: string): void {
  const objectUrl = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = sanitizeDownloadAttr(filename);
    anchor.rel = "noopener";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    // Defer revocation so the browser has registered the download.
    setTimeout(() => URL.revokeObjectURL(objectUrl), 0);
  }
}

/**
 * Run a single download attempt: re-validate the URL, fetch, stream to a Blob
 * with byte-level progress, and save it. Holds its own `loaded`/`chunks` state,
 * so each call starts progress reporting from 0 with no bytes carried over from
 * a prior attempt. Throws a typed {@link DownloadError} on any failure.
 *
 * The URL allowlist check runs here (not in the caller) so it is re-applied on
 * every retry — a URL can never be fetched without passing validation first.
 * [ASVS V2 — validate the target on each attempt · fail closed]
 */
async function runDownloadAttempt(
  url: string,
  filename: string,
  onProgress: DownloadOptions["onProgress"],
  signal: AbortSignal | undefined,
): Promise<void> {
  // Validate before touching the network — fail closed on hostile URLs.
  assertAllowedUrl(url);

  // Honor an already-aborted signal without issuing a request.
  if (signal?.aborted) {
    throw new DownloadError("aborted");
  }

  let response: Response;
  try {
    response = await fetch(url, {
      method: "GET",
      // Public/signed media URL — never attach cookies or credentials.
      credentials: "omit",
      redirect: "follow",
      signal,
    });
  } catch (cause) {
    throw toDownloadError(cause);
  }

  if (!response.ok || !response.body) {
    // Body deliberately not read/forwarded — fail closed, no upstream detail.
    throw new DownloadError("network");
  }

  // `Content-Length` may be absent (chunked/compressed) → treat total as 0.
  const total = parseContentLength(response.headers.get("Content-Length"));
  const indeterminate = total === 0;

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;

  // Emit an initial 0% so the UI can switch into "downloading" immediately.
  // On a retried attempt this resets the bar — no bytes accumulate across tries.
  onProgress?.({ loaded, total, indeterminate });

  try {
    for (;;) {
      // A single ReadableStream reader is drained strictly one chunk at a time;
      // chunks cannot be read concurrently, so this await is sequential by
      // nature — not the "independent ops" the lint heuristic targets.
      // react-doctor-disable-next-line react-doctor/async-await-in-loop
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        loaded += value.byteLength;
        onProgress?.({ loaded, total, indeterminate });
      }
    }
  } catch (cause) {
    // Best-effort: release the lock so the stream can be GC'd.
    try {
      await reader.cancel();
    } catch {
      // ignore — we're already failing
    }
    throw toDownloadError(cause);
  }

  // Final tick: when the size was known, normalize loaded to total so the bar
  // lands exactly at 100% even if Content-Length under/over-counted slightly.
  onProgress?.({
    loaded: indeterminate ? loaded : total,
    total,
    indeterminate,
  });

  // mp4 container; the array of Uint8Array chunks assembles in order.
  const blob = new Blob(chunks as BlobPart[], { type: "video/mp4" });
  saveBlob(blob, filename);
}

/**
 * Download `url` to a Blob with real, byte-level progress, then save it as
 * `filename`, retrying transient failures with bounded exponential backoff.
 *
 * The URL is allowlist-validated on **every** attempt (fail closed); a transient
 * `network`/`unknown` failure is retried up to `options.maxAttempts` (default
 * {@link DEFAULT_MAX_ATTEMPTS}, clamped to `1..MAX_ATTEMPTS_CEILING`) with an
 * exponential backoff + jitter between tries, so a flaky host is not hammered.
 * Cancellation via `options.signal` is honored both during a request and during
 * a backoff wait, and an abort is rethrown immediately without further retries.
 * With no failures the behavior is identical to a single attempt: one fetch,
 * the same progress ticks, the same save. [ASVS V2 — bounded retry]
 *
 * @throws {DownloadError} `invalid_url` (rejected URL), `aborted` (cancelled),
 *   `network` (request failed / no body), or `unknown`. The thrown error is
 *   user-safe and never carries the URL, query tokens, or internal detail.
 *   [ASVS V16.5 — fail secure, sanitized message]
 */
export async function downloadWithProgress(
  url: string,
  filename: string,
  options: DownloadOptions = {},
): Promise<void> {
  const { onProgress, signal, onAttempt } = options;
  const maxAttempts = resolveMaxAttempts(options.maxAttempts);

  let lastError: DownloadError = new DownloadError("unknown");

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    // Wait before every retry (not the first). Abortable: a cancel mid-backoff
    // settles instantly as "aborted" rather than stalling for the full delay.
    if (attempt > 1) {
      // Retry attempts are inherently sequential: we must wait out the backoff
      // before the next try — there is nothing to parallelize here.
      // react-doctor-disable-next-line react-doctor/async-await-in-loop
      await abortableSleep(backoffDelayMs(attempt), signal);
    }

    // 1-based attempt index; lets the UI render "Retrying (2/3)…".
    onAttempt?.(attempt, maxAttempts);

    try {
      // Each attempt must await the previous one's outcome before deciding to
      // retry — sequential by design, not a parallelizable batch.
      // react-doctor-disable-next-line react-doctor/async-await-in-loop
      await runDownloadAttempt(url, filename, onProgress, signal);
      return; // success — done.
    } catch (error) {
      const downloadError =
        error instanceof DownloadError ? error : toDownloadError(error);

      // User cancellation and rejected URLs are terminal — never retried or
      // backed off. Rethrow immediately so abort isn't masked as a flaky retry.
      if (
        downloadError.kind === "aborted" ||
        downloadError.kind === "invalid_url" ||
        signal?.aborted
      ) {
        throw signal?.aborted ? new DownloadError("aborted") : downloadError;
      }

      lastError = downloadError;
      // Otherwise fall through to back off and retry (if attempts remain).
    }
  }

  // Attempts exhausted on transient failures. The DownloadError message is
  // already generic and carries no URL/token/stack — safe to surface as-is.
  throw lastError;
}

/**
 * @deprecated Use {@link downloadWithProgress} for real progress. Retained for
 * callers that only need a best-effort save with no byte tracking. Validates
 * the URL against the same allowlist, then hands it to the browser; cross-origin
 * URLs may open in a new tab per browser policy (no `<a download>` honoring).
 */
export function triggerDownload(url: string, filename?: string): void {
  // Validate first — never hand an off-allowlist or non-https URL to the DOM.
  assertAllowedUrl(url);

  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename ? sanitizeDownloadAttr(filename) : "";
  anchor.rel = "noopener";
  anchor.target = "_blank";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

/** Parse a `Content-Length` header to a non-negative integer, or 0 if unusable. */
function parseContentLength(raw: string | null): number {
  if (!raw) return 0;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** Map a thrown fetch/stream value to a typed, user-safe {@link DownloadError}. */
function toDownloadError(cause: unknown): DownloadError {
  if (cause instanceof DownloadError) return cause;
  // fetch()/reader reject with an AbortError-named DOMException on cancellation.
  if (cause instanceof DOMException && cause.name === "AbortError") {
    return new DownloadError("aborted", { cause });
  }
  // fetch() rejects with a TypeError on network/CORS failures.
  if (cause instanceof TypeError) {
    return new DownloadError("network", { cause });
  }
  return new DownloadError("unknown", { cause });
}
