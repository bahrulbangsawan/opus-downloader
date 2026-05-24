# packages/config

Shared TypeScript configuration. No code, no build — config only.

- **`tsconfig.base.json`** — the strict base every package extends
  (`extends: "@opus-downloader/config/tsconfig.base.json"`). Notable flags: `strict`,
  `noUncheckedIndexedAccess`, `verbatimModuleSyntax` (use `import type` for type-only
  imports), `noUnusedLocals`/`noUnusedParameters`, `isolatedModules`, `moduleResolution:
  bundler`.

Note: `apps/web` does **not** extend this — it has its own Vite-oriented `tsconfig.json`.
Change compiler defaults for packages here; change app TS settings in `apps/web/tsconfig.json`.
