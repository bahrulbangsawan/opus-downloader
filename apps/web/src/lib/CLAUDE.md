# apps/web/src/lib

App-local helpers (pure, no backend).

- **`download.ts`**
  - `triggerDownload(url, filename?)` — creates a temporary `<a download>` and clicks it.
    Same-origin/direct URLs save to disk; cross-origin URLs open in a new tab (browser policy).
  - `sleep(ms)` — used to stagger bulk downloads so the browser doesn't block the batch.
  - `toFilename(title, position?)` — slugifies a clip title into a `.mp4` filename;
    with a 1-based `position` it prefixes the list number, zero-padded to two digits,
    as `NN.<slug>.mp4` (e.g. `01.my-clip.mp4`).
