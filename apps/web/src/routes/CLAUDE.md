# apps/web/src/routes

TanStack Router **file-based** routes. Each file exports a `Route` from
`createFileRoute("/path")`. Filename maps to URL:

- `__root.tsx` → shared shell (bar + centered container + footer); renders `<Outlet />`.
- `index.tsx` → `/` — projects list.
- `project.$projectId.tsx` → `/project/$projectId` — clips + download UI. `$projectId` is a
  dynamic segment; read it with `Route.useParams()`.

Rules:

- `routeTree.gen.ts` (in `../`) is **auto-generated** — never edit by hand.
- A `.` in a filename becomes a `/` in the path; `$name` becomes a dynamic param.
- Link between routes with `<Link to="/project/$projectId" params={{ projectId }} />`.
- Keep view logic here; shared UI goes in `packages/ui`, data in `../data`, helpers in `../lib`.
