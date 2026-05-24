import { QueryClient } from "@tanstack/react-query";

import { AppError } from "./opus-api";

// ─────────────────────────────────────────────────────────────────────────
// Shared TanStack Query client.
//
// Defaults are tuned for the Opus 30 req/min budget: a generous staleTime
// keeps the cache warm so navigation doesn't refetch, and retries are kept low
// (and skipped entirely for client errors like 429/auth) so a single user
// action never fans out into a burst of upstream requests. [ASVS V4 — respect
// upstream rate limits]
// ─────────────────────────────────────────────────────────────────────────

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Treat data as fresh for a minute — clip lists rarely change mid-session.
      staleTime: 60_000,
      // Keep unused data around for 5 minutes before garbage collection.
      gcTime: 5 * 60_000,
      // At most one extra attempt, and never for non-retryable upstream errors.
      retry: (failureCount, error) => {
        if (error instanceof AppError) {
          // Auth, rate-limit, and upstream/validation failures won't fix on a
          // retry (a missing/invalid key needs user action, not another call).
          if (
            error.kind === "auth" ||
            error.kind === "rate_limit" ||
            error.kind === "upstream" ||
            error.kind === "invalid_response"
          ) {
            return false;
          }
        }
        return failureCount < 1;
      },
      // Don't hammer the API on tab focus; rely on staleTime instead.
      refetchOnWindowFocus: false,
    },
  },
});
