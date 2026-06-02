import { z } from "zod";

// ─────────────────────────────────────────────────────────────────────────
// Trust-boundary validation for the Opus API (proxied via `/api/opus/*`).
//
// Every upstream response is parsed here before the app touches it. The
// philosophy is *fail closed*: schemas are strict on the handful of fields the
// UI actually depends on (a stable id and an HTTPS export URL) and tolerant of
// everything else via `.passthrough()`, so Opus can add keys without breaking
// us. [ASVS V2.2.6 — schema-validate API responses · V12 — HTTPS-only URLs]
// ─────────────────────────────────────────────────────────────────────────

/**
 * An https:// URL. We reject non-TLS endpoints outright so a downgraded or
 * tampered export link can never be handed to the browser. [ASVS V12]
 */
const httpsUrl = z
  .string()
  .trim()
  .url()
  .refine((value) => value.toLowerCase().startsWith("https://"), {
    message: "URL must use https",
  });

/**
 * Hashtags as Opus actually returns them. Observed in the wild as either a real
 * array of strings OR a single space-separated string (e.g. "#a #b #c"), and
 * sometimes absent/null. We normalize all of these to a clean `string[]` so the
 * rest of the app never has to care. Tolerant by design: hashtags are
 * decorative, never a reason to reject an otherwise-valid, downloadable clip.
 */
const hashtagsSchema = z
  .union([z.array(z.string()), z.string()])
  .nullish()
  .transform((value) => {
    if (value == null) return [] as string[];
    const list = Array.isArray(value) ? value : value.split(/\s+/);
    return list.map((tag) => tag.trim()).filter((tag) => tag.length > 0);
  });

/**
 * Per-clip viral scores. Opus nests these under `judgeResult`; every field is
 * optional and coerced to a finite number, since older clips may omit them.
 */
const judgeResultSchema = z
  .object({
    hookScore: z.number().finite().optional(),
    coherenceScore: z.number().finite().optional(),
    connectionScore: z.number().finite().optional(),
    trendScore: z.number().finite().optional(),
  })
  .passthrough();

/**
 * A single exportable clip as returned by `GET /exportable-clips`.
 *
 * Strict where the app relies on it:
 *  - `id` must be a non-empty string (keys React lists + download targets).
 *  - `uriForExport` must be a present https URL — a clip without a valid,
 *    TLS-protected download link is unusable, so parsing fails closed.
 * Tolerant everywhere else (`.passthrough()` keeps unknown keys).
 */
export const rawClipSchema = z
  .object({
    id: z.string().min(1),
    // Opus also exposes a bare curationId; kept for callers that match on it.
    curationId: z.string().min(1).optional(),
    title: z.string().optional(),
    description: z.string().optional(),
    hashtags: hashtagsSchema,
    durationMs: z.number().finite().nonnegative().optional(),
    rank: z.number().finite().optional(),
    score: z.number().finite().optional(),
    judgeResult: judgeResultSchema.optional(),
    // The downloadable mp4. Required + https — this is the whole point of a clip.
    uriForExport: httpsUrl,
    // Preview stream is optional; when present it must also be https.
    uriForPreview: httpsUrl.optional(),
    uriForThumbnail: httpsUrl.optional(),
  })
  .passthrough();

/**
 * Upstream envelope: clips arrive under a `data` array.
 *
 * `/exportable-clips` returns EVERY clip in the project, including ones Opus is
 * still rendering — those have no `uriForExport` yet. We validate each element
 * resiliently: a clip that passes the strict per-clip schema (valid id + present
 * https export URL) is kept; any clip that fails — not-yet-exported, or with a
 * malformed/non-https URL — is DROPPED, not allowed to fail the whole list
 * closed. One unfinished (or tampered) clip must never hide the dozens of valid,
 * downloadable ones. Per-clip fail-closed is preserved, and `download.ts`
 * re-validates the https allowlist before every fetch (defense in depth).
 * The envelope itself stays strict: a non-array `data` is still rejected.
 * [ASVS V2.2.6 — schema-validate · V12 — HTTPS-only]
 */
export const clipsResponseSchema = z
  .object({
    data: z
      .array(rawClipSchema.nullable().catch(null))
      .transform((clips) => clips.filter((clip): clip is RawClip => clip !== null)),
  })
  .passthrough();

export type RawClip = z.infer<typeof rawClipSchema>;
export type ClipsResponse = z.infer<typeof clipsResponseSchema>;

/**
 * Normalized, app-facing clip. This is the only clip shape the rest of the app
 * (routes, store, download engine) should ever see — camelCase, no upstream
 * envelope, and a guaranteed-https `uriForExport`.
 */
export type Clip = {
  id: string;
  title: string;
  description: string;
  durationMs: number;
  /** Top-line viral score (0-100ish), when Opus provides one. */
  score?: number;
  /** Per-dimension scores from `judgeResult`, when present. */
  scores?: {
    hook?: number;
    coherence?: number;
    connection?: number;
    trend?: number;
  };
  hashtags: string[];
  /** Guaranteed-present https mp4 download URL. */
  uriForExport: string;
  /** Optional https preview stream. */
  uriForPreview?: string;
  uriForThumbnail?: string;
};

/** Map a validated raw clip onto the trimmed, app-facing {@link Clip}. */
export function normalizeClip(raw: RawClip): Clip {
  const scores = raw.judgeResult
    ? {
        hook: raw.judgeResult.hookScore,
        coherence: raw.judgeResult.coherenceScore,
        connection: raw.judgeResult.connectionScore,
        trend: raw.judgeResult.trendScore,
      }
    : undefined;

  return {
    id: raw.id,
    title: raw.title ?? "Untitled clip",
    description: raw.description ?? "",
    durationMs: raw.durationMs ?? 0,
    score: raw.score,
    scores,
    // `hashtagsSchema` already normalized this to a clean string[] (never null).
    hashtags: raw.hashtags,
    uriForExport: raw.uriForExport,
    uriForPreview: raw.uriForPreview,
    uriForThumbnail: raw.uriForThumbnail,
  };
}
