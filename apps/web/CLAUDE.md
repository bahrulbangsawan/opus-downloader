# apps/web

The Opus Downloader frontend. Vite 8 + React 19 + TanStack Router. Dev server on **port
3001** (`vite.config.ts`).

## Routing (file-based)

Routes live in `src/routes/`. Filename → URL:

- `__root.tsx` — app shell: centered container (`max-w-[34rem]`), sticky top bar, footer.
- `index.tsx` — `/` projects list.
- `project.$projectId.tsx` — `/project/$projectId` clips list + downloads (`$` = dynamic
  param, read with `Route.useParams()`).

`routeTree.gen.ts` is **generated** by `@tanstack/router-plugin` — never edit it. Add a
route by creating a file here that exports `createFileRoute("/path")`.

## Styling

Tailwind v4 utilities backed by tokens from `@opus-downloader/ui/globals.css`, imported via
`src/index.css`. Use token-backed utilities (`bg-paper`, `text-ink`, `bg-accent`,
`border-line`, `font-display`, `font-mono`) — don't inline colours. Fonts (Inter Tight /
Inter / JetBrains Mono) load via `<link>` in `index.html`.

## Aliases

`@/*` → `src/*`; `@opus-downloader/ui/*` → `packages/ui/src/*`. This app's `tsconfig.json`
is Vite-oriented and stands alone (it does not extend `packages/config`).

## App-specific notes

- Data is static (`src/data/projects.ts`); downloads are client-side (`src/lib/download.ts`).
- `main.tsx` bootstraps the router and uses `components/loader.tsx` as the pending fallback.
- No theme provider / dark mode — single light theme with one ink-blue accent.
