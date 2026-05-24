import { useId, useState } from "react";

import { Check, Eye, EyeOff, KeyRound, Trash2 } from "lucide-react";

import { maskApiKey, useApiKey, validateApiKey } from "@/lib/api-key";
import { queryClient } from "@/lib/query-client";

// ─────────────────────────────────────────────────────────────────────────
// Reusable Opus API key setup form (local-first).
//
// Two modes driven by whether a key is stored:
//   • View   — a key is set: show a masked confirmation + Replace / Remove.
//   • Set     — no key, or the user chose Replace: a password field (with a
//               show/hide toggle) + Save, validated with the same rules the
//               proxy enforces.
//
// Saving or removing the key invalidates the cached Opus queries so any open
// clip list refetches with the new credential. The key is never rendered in
// full and is held only in `localStorage` via `lib/api-key.ts`.
//
// Accessibility [WCAG 2.2 AA]: label + persistent hint linked via
// aria-describedby, errors linked + announced with role="alert", aria-invalid
// flips on failure, the reveal toggle is a real aria-pressed button with an
// accessible name, and every control clears the 2.75rem touch target with a
// visible focus ring. The dashboard link uses rel="noopener noreferrer".
// ─────────────────────────────────────────────────────────────────────────

const DASHBOARD_URL = "https://clip.opus.pro/dashboard";

const PRIMARY_BTN =
  "inline-flex min-h-[2.75rem] shrink-0 items-center justify-center gap-1.5 rounded-md bg-accent px-4 font-medium text-on-accent outline-none transition-colors duration-[120ms] ease-out hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent motion-reduce:transition-none";

const SECONDARY_BTN =
  "inline-flex min-h-[2.75rem] shrink-0 items-center justify-center gap-1.5 rounded-md border border-line-strong bg-paper px-4 text-sm font-medium text-ink outline-none transition-colors duration-[120ms] ease-out hover:border-accent hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent active:translate-y-px motion-reduce:transition-none motion-reduce:active:translate-y-0";

const DANGER_BTN =
  "inline-flex min-h-[2.75rem] shrink-0 items-center justify-center gap-1.5 rounded-md border border-line-strong bg-paper px-4 text-sm font-medium text-ink-soft outline-none transition-colors duration-[120ms] ease-out hover:border-accent-strong hover:text-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent active:translate-y-px motion-reduce:transition-none motion-reduce:active:translate-y-0";

/** Drop cached Opus data so an open clip list refetches with the new key. */
function refreshClips(): void {
  void queryClient.invalidateQueries({ queryKey: ["opus"] });
}

export function ApiKeyForm() {
  const { apiKey, hasKey, setKey, clearKey } = useApiKey();
  const inputId = useId();
  const hintId = useId();
  const errorId = useId();

  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [reveal, setReveal] = useState(false);
  // True when the user wants to replace an existing key (forces Set mode).
  const [editing, setEditing] = useState(false);

  const showInput = !hasKey || editing;

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = validateApiKey(draft);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    try {
      setKey(result.value);
    } catch (cause) {
      // setApiKey re-validates and throws a user-safe message on failure.
      setError(cause instanceof Error ? cause.message : "Couldn’t save the key.");
      return;
    }
    setDraft("");
    setReveal(false);
    setEditing(false);
    setError(null);
    refreshClips();
  }

  function handleRemove() {
    clearKey();
    setDraft("");
    setReveal(false);
    setEditing(false);
    setError(null);
    refreshClips();
  }

  // ── View mode: a key is already set ────────────────────────────────────────
  if (!showInput && apiKey) {
    return (
      <div className="flex flex-col gap-3">
        <div className="flex items-center gap-2.5 rounded-md border border-line bg-surface px-3 py-2.5">
          <span className="grid size-7 shrink-0 place-items-center rounded-md bg-accent-soft text-accent">
            <Check className="size-4" strokeWidth={2.5} aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-ink">API key saved</p>
            <p className="truncate font-mono text-xs text-muted">{maskApiKey(apiKey)}</p>
          </div>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <button
            type="button"
            onClick={() => {
              setEditing(true);
              setDraft("");
            }}
            className={SECONDARY_BTN}
          >
            <KeyRound className="size-4" strokeWidth={2.25} aria-hidden="true" />
            Replace key
          </button>
          <button type="button" onClick={handleRemove} className={DANGER_BTN}>
            <Trash2 className="size-4" strokeWidth={2.25} aria-hidden="true" />
            Remove
          </button>
        </div>
      </div>
    );
  }

  // ── Set / replace mode ─────────────────────────────────────────────────────
  return (
    <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-2">
      <label htmlFor={inputId} className="font-mono text-xs font-medium text-ink-soft">
        Opus API key
      </label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <input
            id={inputId}
            name="opus-api-key"
            type={reveal ? "text" : "password"}
            inputMode="text"
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={draft}
            onChange={(event) => {
              setDraft(event.target.value);
              if (error) setError(null);
            }}
            placeholder="Paste your Opus API key"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${hintId} ${errorId}` : hintId}
            className="min-h-[2.75rem] w-full rounded-md border border-line bg-surface pl-3 pr-11 font-mono text-sm text-ink outline-none transition-colors duration-[120ms] ease-out placeholder:text-muted focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/40 motion-reduce:transition-none aria-[invalid=true]:border-accent-strong"
          />
          <button
            type="button"
            onClick={() => setReveal((value) => !value)}
            aria-label={reveal ? "Hide key" : "Show key"}
            aria-pressed={reveal}
            className="absolute right-1 top-1/2 grid size-9 -translate-y-1/2 place-items-center rounded-md text-muted outline-none transition-colors duration-[120ms] ease-out hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent motion-reduce:transition-none"
          >
            {reveal ? (
              <EyeOff className="size-4" strokeWidth={2.25} aria-hidden="true" />
            ) : (
              <Eye className="size-4" strokeWidth={2.25} aria-hidden="true" />
            )}
          </button>
        </div>
        <div className="flex gap-2">
          <button type="submit" className={PRIMARY_BTN}>
            <Check className="size-4" strokeWidth={2.25} aria-hidden="true" />
            Save
          </button>
          {hasKey && editing ? (
            <button
              type="button"
              onClick={() => {
                setEditing(false);
                setDraft("");
                setError(null);
              }}
              className={SECONDARY_BTN}
            >
              Cancel
            </button>
          ) : null}
        </div>
      </div>
      <p id={hintId} className="text-xs leading-relaxed text-ink-soft">
        Stored only in this browser and sent straight to Opus — never to us. Find your key in your{" "}
        <a
          href={DASHBOARD_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="rounded-sm text-accent underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          OpusClip account settings
        </a>
        .
      </p>
      {error ? (
        <p id={errorId} role="alert" className="font-mono text-xs text-accent-strong">
          {error}
        </p>
      ) : null}
    </form>
  );
}
