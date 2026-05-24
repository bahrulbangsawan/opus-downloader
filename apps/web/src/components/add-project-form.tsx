import { useId, useState } from "react";

import { Plus } from "lucide-react";
import { z } from "zod";

import { listClipsByProject } from "@/lib/opus-api";
import { addProject } from "@/lib/store";

// ─────────────────────────────────────────────────────────────────────────
// Add-project-by-ID form for the projects list (`/`).
//
// The project list IS the localStorage registry — the Opus API has no
// list-projects endpoint — so this form is the ONLY way a project enters the
// app. The id is whitelist-validated with the SAME conservative, URL-safe
// charset and length bound the store enforces, and we fail closed on anything
// else so a malformed id never reaches storage or the `/project/$projectId`
// route. [ASVS V2.2.2 · V2.2.4 — allowlist + length, fail closed]
//
// Finder helper: the project id lives in the OpusClip dashboard URL, so the
// input is forgiving — `normalizeProjectId` accepts a raw id, a
// `projectId.clipId` composite, or a pasted clip.opus.pro URL and reduces it to
// the bare project id. The normalized result is still validated, so anything
// unparseable fails closed exactly as before.
//
// Adding is optimistic + instant (`addProject`); the clip count is fetched
// afterwards as best-effort enrichment that never blocks or fails the add.
//
// Accessibility [WCAG 2.2 AA]: the input has an associated <label>, a persistent
// hint linked via aria-describedby, errors are additionally linked + announced
// with role="alert", aria-invalid flips on failure, and both controls clear
// ≥2.75rem with visible focus rings. The dashboard link uses
// rel="noopener noreferrer" to prevent reverse tabnabbing. [ASVS V3]
// ─────────────────────────────────────────────────────────────────────────

const FIELD_LABEL = "Add project by ID";
const DASHBOARD_URL = "https://clip.opus.pro/dashboard";

const projectIdSchema = z
  .string()
  .trim()
  .min(1, "Enter a project ID.")
  .regex(/^[A-Za-z0-9._-]{1,128}$/, "Use letters, numbers, dot, underscore, or hyphen (max 128).");

// Route words that are never the project id, so URL parsing skips them.
const RESERVED_URL_SEGMENTS = new Set([
  "dashboard",
  "project",
  "projects",
  "library",
  "clip",
  "clips",
  "result",
  "clip-result",
  "share",
]);

/**
 * Reduce forgiving input to a bare project id. Best-effort only — the result is
 * still whitelist-validated by `projectIdSchema`, so anything unparseable fails
 * closed downstream. Accepts:
 *   - a raw id (returned unchanged),
 *   - a `projectId.clipId` composite (Opus ids are dotless, so a lone dot is the
 *     composite separator; tokens with 0 or ≥2 dots are left untouched), or
 *   - a clip.opus.pro URL (the id is pulled from the last meaningful path segment).
 */
function normalizeProjectId(raw: string): string {
  let token = raw.trim();
  if (token === "") return token;

  // Pasted URL (or bare host/path) → take the last non-reserved path segment.
  if (token.includes("/")) {
    try {
      const url = new URL(token.includes("://") ? token : `https://${token}`);
      const segments = url.pathname.split("/").filter(Boolean);
      const candidate = [...segments].reverse().find((s) => !RESERVED_URL_SEGMENTS.has(s.toLowerCase()));
      token = candidate ?? segments.at(-1) ?? token;
    } catch {
      // Not a parseable URL — leave the token for validation to reject.
    }
  }

  // `projectId.clipId` composite → keep the project id (left of the single dot).
  const parts = token.split(".");
  if (
    parts.length === 2 &&
    /^[A-Za-z0-9_-]+$/.test(parts[0] ?? "") &&
    /^[A-Za-z0-9_-]+$/.test(parts[1] ?? "")
  ) {
    token = parts[0] ?? token;
  }

  return token;
}

export function AddProjectForm() {
  const inputId = useId();
  const hintId = useId();
  const errorId = useId();
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const result = projectIdSchema.safeParse(normalizeProjectId(value));
    if (!result.success) {
      setError(result.error.issues[0]?.message ?? "Invalid project ID.");
      return;
    }

    const projectId = result.data;
    setError(null);
    setValue("");

    // Optimistic + instant: the card appears immediately. `addProject` is
    // idempotent, so re-adding an existing id just refreshes its metadata.
    addProject({ projectId });

    // Best-effort enrichment — never blocks or fails the add.
    void enrichProjectClipCount(projectId);
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-2">
      <label htmlFor={inputId} className="font-mono text-xs font-medium text-ink-soft">
        {FIELD_LABEL}
      </label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          id={inputId}
          name="projectId"
          type="text"
          inputMode="text"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          value={value}
          onChange={(event) => {
            setValue(event.target.value);
            if (error) setError(null);
          }}
          placeholder="Project ID, projectId.clipId, or a clip.opus.pro URL"
          aria-label={FIELD_LABEL}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${hintId} ${errorId}` : hintId}
          className="min-h-[2.75rem] w-full flex-1 rounded-md border border-line bg-surface px-3 font-mono text-sm text-ink outline-none transition-colors duration-[120ms] ease-out placeholder:text-muted focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/40 motion-reduce:transition-none aria-[invalid=true]:border-accent-strong"
        />
        <button
          type="submit"
          className="inline-flex min-h-[2.75rem] shrink-0 items-center justify-center gap-1.5 rounded-md bg-accent px-4 font-medium text-on-accent outline-none transition-colors duration-[120ms] ease-out hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent motion-reduce:transition-none"
        >
          <Plus className="size-4" strokeWidth={2.25} aria-hidden="true" />
          Add
        </button>
      </div>
      <p id={hintId} className="text-xs leading-relaxed text-ink-soft">
        Open a project in your{" "}
        <a
          href={DASHBOARD_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="rounded-sm text-accent underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          OpusClip dashboard
        </a>
        , and the project ID is in its URL. Pasting the URL or a clip ID (
        <span className="font-mono">projectId.clipId</span>) works too.
      </p>
      {error ? (
        <p id={errorId} role="alert" className="font-mono text-xs text-accent-strong">
          {error}
        </p>
      ) : null}
    </form>
  );
}

/**
 * Fetch a project's clips and cache its count via `addProject` (an idempotent
 * metadata refresh). Silent on failure — enrichment is a nicety, not a
 * requirement, and opus-api only ever surfaces generic, secret-free errors.
 * [ASVS V16.5]
 */
async function enrichProjectClipCount(projectId: string): Promise<void> {
  try {
    const clips = await listClipsByProject(projectId);
    addProject({ projectId, clipCount: clips.length });
  } catch {
    // Intentionally ignored: the optimistic registry entry already stands.
  }
}
