# packages/ui/src/styles

- **`globals.css`** — the design system + Tailwind entry, imported app-side as
  `@opus-downloader/ui/globals.css`. Contains:
  - the Hallmark design stamp (top comment),
  - `@import "tailwindcss"` and `@source` globs (which files Tailwind scans for classes),
  - the **`@theme` token block** — `--color-*`, `--font-*`, `--radius-*`, `--ease-*`,
  - a `@layer base` (resets, body background/colour/font, selection).

This is **the** place to change colours, fonts, radius, and motion easings. Tokens generate
Tailwind utilities (`--color-accent` → `bg-accent`/`text-accent`/`border-accent`;
`--font-display` → `font-display`). Reference tokens by name — never inline hex/OKLCH.

Current palette: light, near-monochrome (`paper`/`ink`/`surface`/`muted`/`line`) + one
ink-blue `accent`. Type: Inter Tight (display) · Inter (UI) · JetBrains Mono (numeric meta).
