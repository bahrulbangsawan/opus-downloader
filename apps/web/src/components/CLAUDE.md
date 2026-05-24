# apps/web/src/components

App-local React components (not shared across the monorepo).

- **`loader.tsx`** — spinner used as the router's `defaultPendingComponent` (`main.tsx`).

For buttons, inputs, cards, and other primitives, import from the shared package
(`@opus-downloader/ui/components/*`) rather than re-implementing here. Put a component here
only when it's specific to this app.
