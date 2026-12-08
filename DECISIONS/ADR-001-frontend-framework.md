# ADR-001: Frontend Framework and Build Toolchain

- **Status:** Accepted
- **Date:** 2026-12-08

## Context and Problem

SyncSpace requires a responsive, highly interactive single-page application hosting a rich-text collaborative editor (Tiptap + Yjs), live cursor overlays, drag-and-drop Kanban boards, and real-time notifications while maintaining strict TypeScript safety and fast local builds.

## Available Alternatives

1. **React + TypeScript + Vite + Tailwind CSS + shadcn/ui**
2. **Next.js (App Router)**
3. **Vue 3 + Nuxt**

## Selected Solution

React 18+ with TypeScript, Vite, Tailwind CSS, and shadcn/ui-pattern accessible components.

## Reason for Selection

- SyncSpace is an authenticated, stateful real-time application behind a dedicated NestJS REST + Socket.IO backend; SSR/RSC adds hydration complexity around client-side WebSocket connections and Yjs `Y.Doc` instances without significant SEO benefit.
- Vite provides near-instant HMR and clean SPA bundling.
- React has first-class Tiptap (`@tiptap/react`) and shadcn/ui (Radix UI primitives) support.

## Advantages

- Clear separation between frontend SPA and NestJS API/WebSocket server.
- Strong TypeScript ergonomics and ecosystem maturity for collaborative editors.
- Fast local dev feedback loop.

## Disadvantages

- No built-in server-side rendering for public marketing pages (not required in SyncSpace scope).
- Client-side routing and data fetching must be explicitly structured (React Router + TanStack Query / clean API client).

## Trade-offs

Trades SSR/SEO capabilities for simpler real-time client state management and cleaner decoupling from the NestJS backend.

## Consequences

- Frontend lives in `frontend/` and communicates exclusively via REST (`/api/v1`) and Socket.IO.
- Requires explicit CORS configuration on the NestJS server.

## Conditions Under Which This Decision Should Be Reconsidered

If SyncSpace expands to require public SEO-indexed published pages or edge SSR rendering.
