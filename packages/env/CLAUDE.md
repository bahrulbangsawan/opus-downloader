# packages/env

Typed, validated environment variables via `@t3-oss/env-core` + `zod`.

- Exports `./web` → `src/web.ts`, which exports `env` from `createEnv(...)`.
- **Currently defines no required variables** — the app needs no keys to run.

Add a variable by extending the schema in `src/web.ts`, then import it as
`import { env } from "@opus-downloader/env/web"`. For browser-exposed values in the Vite app,
use the `VITE_`-prefixed convention (only those are sent to the client).
