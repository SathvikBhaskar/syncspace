# SyncSpace Frontend

React 19 + TypeScript + Vite 8 collaborative workspace client for **SyncSpace**.

## Architecture (`src/`)

- **Auth & Multi-Tab Coordination (`lib/api.ts`, `contexts/AuthContext.tsx`):** Holds `15m` access JWTs strictly in memory, coordinates cross-tab cookie refresh via `navigator.locks` and `BroadcastChannel`, and pairs cookie requests with `X-Requested-With: SyncSpace`.
- **Route Code Splitting (`App.tsx`, `vite.config.ts`):** Lazy-loaded route chunks protected by `ChunkErrorBoundary` keep the landing (`/`) and sign-in (`/login`) initial JS payloads lightweight without shipping editor/board libraries upfront.
- **Collaborative Editor (`pages/DocumentEditorPage.tsx`, `lib/yjs-socket-provider.ts`):** Tiptap v3 + Yjs binary delta synchronization over Socket.IO `/collaboration`, Awareness peer cursors, offline buffering with reconnect state-vector sync, URL link sanitization, and version restoration handling.
- **Kanban, Comments & Search (`pages/BoardDetailPage.tsx`, `components/`):** `@dnd-kit` drag-and-drop and keyboard movement with optimistic rollback on `409 Conflict`, live `board:event` and notification push, `@mention` composer, `Ctrl/Cmd+K` search modal, dark/light themes, and accessible focus-trap dialogs (`useFocusTrap.ts`).

## Requirements & Commands

- **Node.js:** `^20.19.0 || ^22.12.0 || >=24.0.0`

```bash
npm ci
npm run dev          # Vite dev server (:5173)
npm run lint         # Oxlint static check
npm run build        # tsc -b + vite build

# From repository root (boots backend on :3001 against syncspace_test + Vite on :5173):
node scripts/run-e2e.mjs
```

See the root [README.md](../README.md) and [DEPLOYMENT.md](../DEPLOYMENT.md) for full setup and Nginx production bundling details.
