import { useSyncExternalStore } from "react";

// ─────────────────────────────────────────────────────────────────────────
// Local-first Opus API key (bring-your-own-key).
//
// There is NO server-side secret anywhere in this app. The user pastes their
// own Opus bearer token into the Settings UI; it is persisted ONLY in this
// browser's `localStorage` (namespaced under `opus-downloader:*`, like every
// other piece of app state) and is attached per-request to the SAME-ORIGIN
// proxy (`/api/opus/*`) via the `X-Opus-Key` header. The proxy — the Vite dev
// server locally, a Cloudflare Worker in production — forwards it upstream as
// `Authorization: Bearer …` and never stores or logs it. The key never reaches
// any third party other than Opus itself.
//
// Security posture [ASVS V14.2 · V1/V2 — validate at the boundary]:
//   • Stored client-side only: this is a personal, account-less tool, so the
//     key lives where the user controls it. The trade-off (a successful XSS
//     could read it) is mitigated by the app's strict CSP, no third-party
//     scripts, and React-escaped rendering — and the user can wipe it any time
//     from Settings or by clearing site data.
//   • Validated before storage AND before transport: no whitespace/control
//     chars (which would otherwise allow HTTP header injection downstream) and
//     a sane length bound. Fails closed.
//   • Never rendered in full — {@link maskApiKey} shows only a short suffix.
// ─────────────────────────────────────────────────────────────────────────

/** localStorage key. Shares the `opus-downloader:*` namespace with the store. */
const STORAGE_KEY = "opus-downloader:api-key";

/**
 * Same-tab change signal. The `storage` event only fires in OTHER tabs, so we
 * also dispatch this custom event to notify subscribers in the current tab.
 */
const CHANGE_EVENT = "opus-downloader:api-key-changed";

/** Header the client sends to the same-origin proxy carrying the user's key. */
export const API_KEY_HEADER = "X-Opus-Key";

const MIN_KEY_LENGTH = 8;
const MAX_KEY_LENGTH = 1024;

/**
 * Reject any whitespace plus C0 control chars (0x00–0x1F) and DEL (0x7F). The
 * value is forwarded verbatim into an HTTP `Authorization` header by the proxy,
 * so this is the entry-boundary defense against header injection. Opus tokens
 * are opaque, whitespace-free strings, so this never rejects a legitimate key.
 * [ASVS V1.2 · V2.2]
 */
const CONTROL_OR_WHITESPACE = /[\u0000-\u001F\u007F\s]/;

export type ApiKeyValidation = { ok: true; value: string } | { ok: false; message: string };

/**
 * Validate a candidate key. Returns the trimmed value on success or a
 * user-safe message on failure — the same rules the proxy enforces server-side.
 */
export function validateApiKey(raw: string): ApiKeyValidation {
  const value = raw.trim();
  if (value.length === 0) return { ok: false, message: "Enter your Opus API key." };
  if (CONTROL_OR_WHITESPACE.test(value)) {
    return { ok: false, message: "The key can’t contain spaces or line breaks." };
  }
  if (value.length < MIN_KEY_LENGTH) return { ok: false, message: "That key looks too short." };
  if (value.length > MAX_KEY_LENGTH) return { ok: false, message: "That key is too long." };
  return { ok: true, value };
}

/** True only when `localStorage` is reachable (guards SSR / privacy modes). */
function canUseStorage(): boolean {
  try {
    return typeof window !== "undefined" && typeof window.localStorage !== "undefined";
  } catch {
    // Accessing localStorage can throw in some sandboxed/disabled contexts.
    return false;
  }
}

/** Read the stored key, or `null` when unset/unavailable. */
export function getApiKey(): string | null {
  if (!canUseStorage()) return null;
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    return value && value.length > 0 ? value : null;
  } catch {
    return null;
  }
}

function notifyChange(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

/**
 * Persist a key after validating it. Throws an `Error` (with a user-safe
 * message) on an invalid key, so callers can surface it; the UI pre-validates
 * with {@link validateApiKey} for inline feedback.
 */
export function setApiKey(raw: string): void {
  const result = validateApiKey(raw);
  if (!result.ok) throw new Error(result.message);
  if (!canUseStorage()) return;
  window.localStorage.setItem(STORAGE_KEY, result.value);
  notifyChange();
}

/** Remove the stored key. */
export function clearApiKey(): void {
  if (!canUseStorage()) return;
  window.localStorage.removeItem(STORAGE_KEY);
  notifyChange();
}

/** Render-safe masked form: a fixed dot run plus the last 4 chars only. */
export function maskApiKey(key: string): string {
  return `••••••••${key.slice(-4)}`;
}

/**
 * Subscribe to key changes from this tab (custom event) and other tabs
 * (`storage` event), so every `useApiKey()` consumer stays in sync.
 */
function subscribe(callback: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (event: StorageEvent) => {
    // React to our key, or to a full localStorage clear (key === null).
    if (event.key === null || event.key === STORAGE_KEY) callback();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(CHANGE_EVENT, callback);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(CHANGE_EVENT, callback);
  };
}

export type UseApiKey = {
  /** The stored key, or `null` when unset. */
  apiKey: string | null;
  /** Convenience flag: a key is present. */
  hasKey: boolean;
  /** Persist a new key (throws on an invalid value). */
  setKey: (raw: string) => void;
  /** Remove the stored key. */
  clearKey: () => void;
};

/**
 * Reactive accessor for the API key. Re-renders on changes from this tab or
 * another tab. `getApiKey` returns a primitive string|null, so React's
 * `Object.is` snapshot comparison is stable (no render loop).
 */
export function useApiKey(): UseApiKey {
  const apiKey = useSyncExternalStore(subscribe, getApiKey, () => null);
  return { apiKey, hasKey: apiKey !== null, setKey: setApiKey, clearKey: clearApiKey };
}
