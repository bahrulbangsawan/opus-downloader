# packages/ui

Shared design system + UI primitives, consumed by apps as `@opus-downloader/ui/*`.

## Exports (`package.json`)

- `./globals.css` → `src/styles/globals.css` — Tailwind entry **and** design tokens.
- `./components/*` → `src/components/*.tsx` — shadcn/ui primitives.
- `./lib/*` → `src/lib/*.ts` — helpers (`cn`).
- `./hooks/*` → `src/hooks/*.ts` — shared hooks.
- `./postcss.config` → `postcss.config.mjs`.

## Design tokens — the single source of truth

`src/styles/globals.css` holds the `@theme` token block (`--color-*`, `--font-*`,
`--radius-*`, `--ease-*`), `@import "tailwindcss"`, the `@source` scan globs, and the base
layer. **Edit colours/fonts/spacing here.** The top comment is the Hallmark design stamp.

## Primitives

`src/components/*` are shadcn/ui components (button, card, checkbox, dropdown-menu, input,
label, skeleton, sonner) built on `@base-ui/react`, `class-variance-authority`, and
`tailwind-merge`. Add more with:

```bash
npx shadcn@latest add <name> -c packages/ui
```

> **Gotcha:** these primitives were generated against the original shadcn token names
> (`--primary`, `--background`, `--border`, `--popover`, `--ring`, `--radius`…). Those were
> removed when the palette was replaced with the minimal Hallmark set
> (`--color-ink/paper/surface/accent/line…`). Until they're restyled to the new tokens (or
> the old names re-added), importing them will render unstyled. The web app currently uses
> custom token-backed markup instead of these.

Extends `@opus-downloader/config/tsconfig.base.json`. Source-only — no build step.
