# packages/

Shared workspace packages, registered via `packages/*` in the root `package.json`. Apps
consume them by name (`@opus-downloader/<pkg>`) with `workspace:*`.

- **`ui/`** — design tokens (`globals.css`) + shadcn/ui primitives + the `cn()` helper.
- **`env/`** — typed environment variables (`@t3-oss/env-core` + zod).
- **`config/`** — shared `tsconfig.base.json` that packages extend.

These are source-only (no build step); consumers import the `.ts`/`.tsx`/`.css` directly via
each package's `exports` map.
