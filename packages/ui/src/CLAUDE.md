# packages/ui/src

Source for the shared UI package.

- **`styles/`** — `globals.css`: design tokens (`@theme`) + Tailwind entry. Edit tokens here.
- **`components/`** — shadcn/ui primitives.
- **`lib/`** — helpers (`utils.ts` → `cn`).
- **`hooks/`** — shared React hooks (currently empty).

Everything is exported directly from source via the `exports` map in `../package.json` (no
compile step).
