import { queryOptions } from "@tanstack/react-query";
import type { z } from "zod";

import { API_KEY_HEADER, getApiKey } from "./api-key";
import { type Clip, clipsResponseSchema, normalizeClip } from "./schemas";

// ─────────────────────────────────────────────────────────────────────────
// Typed Opus API client.
//
// The browser ALWAYS talks to the same-origin proxy (`/api/opus/*`), attaching
// the user's locally-stored key via the `X-Opus-Key` header; the proxy (Vite in
// dev, a Worker in prod) forwards it upstream as a bearer. With no key set we
// fail closed with a typed `auth` error instead of issuing a doomed request.
// Every response is Zod-validated at the boundary and every failure is funneled
// through `toAppError`, which throws a typed, user-safe error — raw upstream
// bodies, status text, and tokens are never surfaced or logged.
// [ASVS V2.2.6 · V16.5 — fail-secure, generic errors]
// ─────────────────────────────────────────────────────────────────────────

/** Same-origin proxy prefix. Never call https://api.opus.pro directly. */
const OPUS_PROXY_PREFIX = "/api/opus";

/**
 * Discriminated error kinds. Routes can branch on `kind` for tailored UI
 * (e.g. a "too many requests" hint) without ever seeing upstream internals.
 */
export type AppErrorKind =
  | "network" // request never completed (offline, DNS, CORS, abort)
  | "auth" // no key set locally, or upstream rejected it (401/403)
  | "rate_limit" // upstream 429 — respect the 30 req/min budget
  | "upstream" // other non-2xx from Opus (server/etc.), details withheld
  | "invalid_response" // 2xx body failed schema validation (fail closed)
  | "unknown";

/** Generic, user-safe copy per error kind. Contains no upstream detail. */
const USER_MESSAGE: Record<AppErrorKind, string> = {
  network: "Couldn't reach the server. Check your connection and try again.",
  auth: "Your Opus API key is missing or invalid. Open Settings to update it.",
  rate_limit: "Too many requests. Please wait a moment and try again.",
  upstream: "Something went wrong loading clips. Please try again.",
  invalid_response: "Received an unexpected response. Please try again.",
  unknown: "Something went wrong. Please try again.",
};

/**
 * Typed application error. `message` is always safe to render to a user.
 * Any sensitive technical context stays in non-enumerable `cause` and is never
 * included in the thrown message. [ASVS V16.5.3]
 */
export class AppError extends Error {
  readonly kind: AppErrorKind;
  /** HTTP status when the failure originated from a response. */
  readonly status?: number;

  constructor(kind: AppErrorKind, options?: { status?: number; cause?: unknown }) {
    super(USER_MESSAGE[kind]);
    this.name = "AppError";
    this.kind = kind;
    this.status = options?.status;
    if (options?.cause !== undefined) this.cause = options.cause;
  }
}

/**
 * Structured, secret-free diagnostic logger. Logs only the error kind and (for
 * upstream failures) the numeric status — never the URL with query params, the
 * response body, headers, or the bearer token. [ASVS V16.2.5 · V16.5.5]
 */
function logFailure(kind: AppErrorKind, status?: number): void {
  // Single structured record; no string interpolation of untrusted/secret data.
  console.error({
    event: "opus_api.request_failed",
    kind,
    ...(status === undefined ? {} : { status }),
  });
}

/**
 * Central error mapper. Converts any thrown value or non-OK response into a
 * typed {@link AppError}, logs a safe diagnostic, and returns it for throwing.
 * This is the only place errors are classified — there is no other path that
 * could leak upstream text.
 */
function toAppError(input: { status?: number; cause?: unknown }): AppError {
  let kind: AppErrorKind;

  if (input.status !== undefined) {
    if (input.status === 429) kind = "rate_limit";
    else if (input.status === 401 || input.status === 403) kind = "auth";
    else kind = "upstream";
  } else if (input.cause instanceof TypeError) {
    // fetch() rejects with TypeError on network/CORS failures.
    kind = "network";
  } else if (input.cause instanceof AppError) {
    // Already classified (e.g. a validation failure bubbling up): preserve it.
    return input.cause;
  } else {
    kind = "unknown";
  }

  logFailure(kind, input.status);
  return new AppError(kind, { status: input.status, cause: input.cause });
}

/**
 * Validate a JSON body against a schema, failing closed. A parse failure means
 * a required field (e.g. an https `uriForExport`) was missing or malformed, so
 * we reject the whole response rather than render partial/unsafe data.
 */
function parseOrThrow<TSchema extends z.ZodTypeAny>(
  schema: TSchema,
  body: unknown,
): z.infer<TSchema> {
  const result = schema.safeParse(body);
  if (!result.success) {
    // Note: result.error is intentionally NOT logged or surfaced (it can echo
    // upstream values); we only record the generic kind via toAppError.
    throw toAppError({ cause: new AppError("invalid_response") });
  }
  return result.data;
}

/**
 * Perform a proxied GET and return its parsed, schema-validated JSON body.
 * Centralizes fetch error handling so callers never touch raw responses.
 */
async function getJson<TSchema extends z.ZodTypeAny>(
  path: string,
  schema: TSchema,
  signal?: AbortSignal,
): Promise<z.infer<TSchema>> {
  // Local-first auth: the user's key lives in localStorage. With none set we
  // fail closed with a typed `auth` error so the UI prompts for one, rather than
  // issuing a doomed keyless request. [ASVS V2 — fail closed]
  const apiKey = getApiKey();
  if (!apiKey) {
    throw new AppError("auth");
  }

  let response: Response;
  try {
    response = await fetch(`${OPUS_PROXY_PREFIX}${path}`, {
      method: "GET",
      headers: {
        Accept: "application/json",
        // Carries the key to the SAME-ORIGIN proxy only; the proxy forwards it
        // upstream as `Authorization: Bearer …`. Never sent cross-origin.
        [API_KEY_HEADER]: apiKey,
      },
      // Same-origin proxy; no credentials/cookies are needed or sent.
      credentials: "omit",
      signal,
    });
  } catch (cause) {
    throw toAppError({ cause });
  }

  if (!response.ok) {
    // Body is deliberately not read/forwarded — fail closed with status only.
    throw toAppError({ status: response.status });
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch (cause) {
    // A 2xx body that isn't JSON almost always means the request never reached
    // the Opus proxy: if the app is served on a port WITHOUT the `/api/opus`
    // reverse proxy (the dev server is configured for :3001), this same-origin
    // fetch returns the SPA HTML shell instead of API JSON. Emit a dev-only
    // hint — the Content-Type header only, never the body, which could echo
    // upstream values — so the misconfiguration is obvious. The user-facing
    // error stays generic. [ASVS V16.5]
    if (import.meta.env.DEV) {
      console.error({
        event: "opus_api.non_json_response",
        contentType: response.headers.get("content-type"),
        hint: "Expected JSON from the /api/opus proxy but got a non-JSON body. The dev server and its proxy are configured for http://localhost:3001 — make sure you're loading the app from that port.",
      });
    }
    // A 2xx with an unparseable body is an invalid response.
    throw toAppError({ cause: new AppError("invalid_response", { cause }) });
  }

  return parseOrThrow(schema, body);
}

// ── Endpoints ──────────────────────────────────────────────────────────────

/**
 * List the exportable clips for a project, normalized to the app-facing
 * {@link Clip} shape (sorted by `rank` when Opus provides it).
 *
 * GET `/api/opus/exportable-clips?q=findByProjectId&projectId=<id>`
 */
export async function listClipsByProject(
  projectId: string,
  signal?: AbortSignal,
): Promise<Clip[]> {
  const query = new URLSearchParams({
    q: "findByProjectId",
    projectId,
  });
  const { data } = await getJson(
    `/exportable-clips?${query.toString()}`,
    clipsResponseSchema,
    signal,
  );
  return data.map(normalizeClip);
}

// ── Query keys + options factories ───────────────────────────────────────────

/**
 * Centralized, typed query-key helpers. Route components import these so cache
 * keys stay consistent across `useQuery`, invalidation, and prefetching.
 */
export const opusQueryKeys = {
  all: ["opus"] as const,
  clips: () => [...opusQueryKeys.all, "clips"] as const,
  clipsByProject: (projectId: string) =>
    [...opusQueryKeys.clips(), "byProject", projectId] as const,
};

/**
 * `queryOptions` factory for a project's clips. Use directly with `useQuery`:
 *
 *   const { data } = useQuery(clipsByProjectQueryOptions(projectId));
 *
 * Disabled when `projectId` is empty so it never fires a malformed request.
 */
export function clipsByProjectQueryOptions(projectId: string) {
  return queryOptions({
    queryKey: opusQueryKeys.clipsByProject(projectId),
    queryFn: ({ signal }) => listClipsByProject(projectId, signal),
    enabled: projectId.length > 0,
  });
}
