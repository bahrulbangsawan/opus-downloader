# Opus Downloader

A small, mobile-first web app to browse your [Opus](https://www.opus.pro/) projects and
download their video clips — one at a time or all at once.

It's **local-first**: no account, and no server-side secrets. You bring your own Opus API
key — it's stored only in your browser and sent straight to Opus through a thin same-origin
proxy. The projects you add and your download queue also live entirely in your browser.

## Stack

- **Bun workspaces + Turborepo** — monorepo tooling
- **Vite 8 + React 19** — `apps/web`
- **TanStack Router** — file-based, fully typed routing
- **Tailwind CSS v4** — utility styling, design tokens in `packages/ui`
- **lucide-react** — icons
- **TypeScript** — strict, shared base config in `packages/config`

## Getting started

Install dependencies (uses **Bun** — there is a `bun.lock`, don't mix in npm/pnpm/yarn):

```bash
bun install
```

Run the web app:

```bash
bun dev:web
```

Open **http://localhost:3001**.

## Connecting your Opus account

The app talks to the live Opus API, so it needs **your** Opus API key:

1. Open **Settings** (the gear in the header) and paste your key — find it in your
   [OpusClip account settings](https://clip.opus.pro/dashboard).
2. The key is saved to `localStorage` only; it never touches a server of ours. It's sent per
   request to a same-origin proxy (the Vite dev server locally, a Cloudflare Worker in
   production), which forwards it to Opus as a bearer token.
3. Add a project by its **ID** (it's in your OpusClip dashboard URL), open it, then download
   clips one at a time or all at once.

“Download all” streams each clip in sequence with real byte-progress so the browser doesn’t
block the batch.

## Project structure

```
opus-downloader/
├── apps/
│   └── web/                  # The frontend (Vite + React + TanStack Router)
│       ├── worker/           # Cloudflare Worker: SPA host + /api/opus proxy
│       ├── wrangler.jsonc    # Worker + static-assets + custom-domain config
│       └── src/
│           ├── routes/       # File-based pages (projects, clips, settings, shell)
│           ├── lib/          # api-key, opus-api, store (local-first), download
│           └── components/   # App-local components (forms, cards, bars)
├── packages/
│   ├── ui/                   # Design tokens (globals.css) + shadcn/ui primitives
│   ├── env/                  # Typed environment variables (@t3-oss/env-core)
│   └── config/               # Shared TypeScript base config
```

Most folders contain a `CLAUDE.md` describing their role.

## Deploy to Cloudflare

Production runs as a single **Cloudflare Worker** (`apps/web/worker/index.ts`): it serves the
built SPA from static assets and proxies `/api/opus/*` to Opus — the same local-first model
as dev, with no server-side key.

Prerequisites: a Cloudflare account with the **`bahrul.me` zone** added, plus a one-time
`wrangler login`.

```bash
bun run deploy:web        # vite build + wrangler deploy
```

This uploads `apps/web/dist` and binds the Worker to **https://opus.bahrul.me** —
`custom_domain` auto-creates the DNS record and TLS certificate. Preview the production
Worker locally with `cd apps/web && bun run cf:preview` (build + `wrangler dev`). Domain and
routing live in `apps/web/wrangler.jsonc`.

## Design system

The UI was built with the **Hallmark** design skill: genre _modern-minimal_,
macrostructure _Index-First_, a light near-monochrome palette with one ink-blue accent.

All design tokens (`--color-*`, `--font-*`, `--radius-*`, `--ease-*`) live in one place:

```
packages/ui/src/styles/globals.css   (@theme block)
```

Change colours, fonts, and spacing there. Reference tokens **by name** (Tailwind utilities
like `bg-accent`, or `var(--color-accent)`) — never inline hex/OKLCH values. Build history
is tracked in `.hallmark/log.json`.

## Scripts

| Command | Description |
| --- | --- |
| `bun run dev` | Start everything in dev mode (Turbo) |
| `bun dev:web` | Start only the web app → http://localhost:3001 |
| `bun run build` | Build all apps |
| `bun run check-types` | Build + `tsc --noEmit` across the monorepo |
| `bun run deploy:web` | Build + deploy the Worker to Cloudflare (opus.bahrul.me) |
