# ADR-014: Unified Comments and Workspace-Validated Mentions

- **Status:** Accepted & Verified (Phase 3)
- **Date:** 2026-12-08

## Context and Problem

Teams need threaded discussions and `@mentions` on both Kanban tasks and collaborative documents without duplicating comment models, notification plumbing, or authorization checks, and without allowing malicious payloads to mention arbitrary users outside the target workspace.

## Available Alternatives

1. **Unified polymorphic `Comment` model (`documentId` or `taskId`) + `@[Display Name](uuid)` mention validation against `workspace_members`**
2. **Separate `DocumentComment` and `TaskComment` tables/modules**
3. **Inline Tiptap ProseMirror Yjs relative-position comment marks as the Phase 3 baseline**

## Selected Solution

1. **Unified `CommentsModule` & Schema:** Single `Comment` model scoped to a `Workspace` and linked either to a `Document` or a `Task` (with optional `parentId` reply threading and `resolvedAt`/`resolvedById` resolution state), supporting `documents/:id/comments`, `tasks/:id/comments`, and `/comments/:id` (`PATCH`, `DELETE`, `resolve`, `reopen`).
2. **Structured Mention Token Validation:** Frontend `CommentThreadPanel` inserts `@[Name](uuid)` tokens from workspace member suggestions; `CommentsService` parses UUID mentions, strips control characters via character-code filtering, validates each referenced user against live `workspace_members` rows, drops cross-workspace or nonexistent user IDs, deduplicates IDs, and excludes self-mentions before persisting `mentionedUserIds` and creating transactional notifications (including reply notifications).
3. **Scope Boundary:** Document comments are document-level threads; selection-anchored Yjs relative-position inline annotations remain explicitly deferred beyond Phase 3.

## Reason for Selection

One polymorphic `CommentsModule` eliminates duplicated auth, reply, resolution, and mention-notification logic across tasks and documents while cleanly separating document-level discussion from Yjs binary CRDT internals.

## Advantages

- Consistent comment UX, authorization (`VIEWER` can read; edit/delete/resolve enforced strictly on backend), and real-time `comment.changed` sync across documents and tasks.
- Cross-workspace mention spoofing or unauthorized notification triggers are blocked at persistence time.
- Safe plain-text + structured pill rendering (`CommentThreadPanel`) prevents XSS.

## Disadvantages

- Document comments are not pinned to individual text ranges within a shifting Yjs document.

## Trade-offs

Trades inline selection-anchored comment complexity for a reliable, unified, workspace-isolated discussion system delivered cleanly across both documents and tasks within Phase 3 scope.

## Consequences

- `Comment` schema includes `mentionedUserIds` and `editedAt`.
- `DocumentEditorPage` exposes a Comments drawer alongside `BoardDetailPage` / `TaskDetailDrawer`.

## Conditions Under Which This Decision Should Be Reconsidered

If users require Google-Docs-style highlighted text range comments, store optional Yjs relative position anchors alongside `Comment` without changing task comment semantics.
