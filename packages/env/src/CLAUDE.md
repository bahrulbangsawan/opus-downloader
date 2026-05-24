# packages/env/src

- **`web.ts`** — environment schema for the web app: `createEnv({ emptyStringAsUndefined:
  true })`. Add client/server variables to this `createEnv` call (e.g. a `client` block with
  `VITE_`-prefixed keys validated by zod). Today it declares none.
