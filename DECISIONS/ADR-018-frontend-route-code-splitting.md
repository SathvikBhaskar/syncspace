# ADR-018: Route-Based Lazy Loading and Vite/Rolldown Vendor Chunk Grouping

- **Status:** Accepted & Verified (Phase 4)
- **Date:** 2026-12-09

## Context and Problem

Phase 3 delivered rich Tiptap/Yjs collaboration, `@dnd-kit` Kanban boards, notifications, command search, and workspace administration in a single `1,084.84 kB` monolithic JS build (`318.98 KiB` gzip downloaded even on `/login`). Every cold unauthenticated visitor or dashboard-only user paid the network and parse cost of ProseMirror, Tiptap extensions, Yjs, and `@dnd-kit`.

## Available Alternatives

1. **React `React.lazy` + `Suspense` route splitting + `ChunkErrorBoundary` + `CommandSearchModal` dynamic import + Vite 8 `build.rolldownOptions.output.codeSplitting.groups`**
2. **Keep single-bundle Vite build (`manualChunks` omitted)**
3. **Rewrite UI onto Next.js / SSR framework**

## Selected Solution

1. **Route & Modal Code Splitting (`frontend/src/App.tsx`, `AppShell.tsx`):** Wrapped workspace, document editor, Kanban board, activity, notification, settings, member management pages, and `CommandSearchModal` (`Ctrl/Cmd+K`) in `React.lazy` with accessible `PageLoader` fallbacks and `ChunkErrorBoundary` recovery (`Reload` / retry on deploy chunk mismatch).
2. **Vite 8 / Rolldown Chunk Grouping (`frontend/vite.config.ts`):** Configured `build.rolldownOptions.output.codeSplitting.groups` to isolate `react-vendor`, `tiptap-yjs`, `dnd-kit`, and `socket-io`.

## Reason for Selection

Zero framework churn (preserving React + Vite architecture from `ADR-001`) while achieving immediate initial payload isolation per user route.

## Advantages

- `/login` initial JS gzip dropped **-68.9%** (`318.98 -> 99.23 KiB` gzip, `< 150 kB` target), cutting cold `domContentLoaded` (`143 -> 53.8 ms`) and LCP (`188 -> 112 ms`).
- Workspace overview dashboard `/workspaces/:id` initial JS gzip dropped **-60.7%** (`318.98 -> 125.30 KiB` gzip, `< 200 kB` target).
- Verified clean asset isolation (`scripts/profile-frontend.mjs`): `tiptap-yjs` loads solely on `/documents/:id`; `dnd-kit` loads solely on `/boards/:id`.

## Disadvantages

- Increases total cross-route chunk count (`1 -> 8` on `/login`, `45` total split JS assets) and leaves total aggregate on-disk build size (`1,076.63 KiB` / `342.80 KiB` gzip) slightly higher due to chunk loader boilerplate; Vite warns on the standalone `tiptap-yjs` (`533.42 kB` raw / `168.74 kB` gzip) editor chunk when opening document routes.

## Trade-offs

Trades slightly more HTTP/2 module requests on authenticated navigation and minor chunk-manifest overhead for a ~3.2x smaller unauthenticated `/login` payload and ~2.55x smaller dashboard entry payload.

## Consequences

- Nginx (`frontend/nginx.conf`) caches `/assets/` with `Cache-Control: public, immutable` while keeping `/index.html` `no-store` so stale chunk hashes cannot stick across deploys; `ChunkErrorBoundary` gracefully recovers if a user's open session spans a deployment.

## Conditions Under Which This Decision Should Be Reconsidered

If editor bundle (`tiptap-yjs`) growth degrades mobile document-open startup further and merits lazy-loading optional toolbar/markdown extensions individually.
