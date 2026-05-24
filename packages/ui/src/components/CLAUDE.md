# packages/ui/src/components

shadcn/ui primitives, imported as `@opus-downloader/ui/components/<name>`. Built on
`@base-ui/react`, `class-variance-authority`, and `tailwind-merge` (`cn` from `../lib/utils`).

Present: `button`, `card`, `checkbox`, `dropdown-menu`, `input`, `label`, `skeleton`,
`sonner`.

Add more: `npx shadcn@latest add <name> -c packages/ui` (config in `../../components.json`).

> **Gotcha:** these reference the original shadcn token names (`--primary`, `--background`,
> `--border`, `--popover`, `--ring`…), which were removed from `../styles/globals.css` when
> the palette became the minimal Hallmark set (`--color-ink/paper/surface/accent/line…`).
> They'll render unstyled until restyled to the current tokens or the old names are re-added.
