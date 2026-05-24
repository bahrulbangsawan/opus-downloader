# apps/web/src/data

Static, editable content — the app has **no API**.

- **`projects.ts`** — defines `Project` and `Video` types, the `projects` array, and helpers
  `getProject(id)`, `formatDuration(sec)`, `formatDate(iso)`.

To use real data: replace the sample `projects` entries. Each `Video` needs a direct file
`url` (same-origin/direct links download; cross-origin links open in a tab). Keep `id`s
stable and unique — they key React lists and the `/project/$projectId` route.
