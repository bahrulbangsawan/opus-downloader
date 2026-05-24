# apps/web/src

Source for the web app.

- **`main.tsx`** — entry: creates the TanStack router and mounts React into `#app`.
- **`index.css`** — imports the design tokens (`@opus-downloader/ui/globals.css`).
- **`routeTree.gen.ts`** — generated route tree (do not edit; gitignored output of the plugin).
- **`routes/`** — file-based pages.
- **`data/`** — static, editable project/clip data.
- **`lib/`** — app helpers (client-side download).
- **`components/`** — app-local React components (shared primitives live in `packages/ui`).
