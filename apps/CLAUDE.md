# apps/

Deployable applications. Each app is a Bun workspace and is registered via `apps/*` in the
root `package.json` workspaces.

- **`web/`** — the Opus Downloader frontend (Vite + React + TanStack Router).

To add an app, create a sibling folder with its own `package.json` (name it `web`-style,
referenced by Turbo filters like `-F web`) and depend on shared packages via
`@opus-downloader/*` + `workspace:*`.
