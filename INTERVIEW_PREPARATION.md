# SyncSpace — Interview Preparation Guide

> All explanations, trade-offs, bug case studies, and metrics in this file will be grounded strictly in the implemented SyncSpace codebase.

## 1. 30-Second Pitch (Draft Baseline)

SyncSpace is a real-time collaborative workspace combining multi-user rich-text document editing, Kanban task management, and team RBAC. Built with React, TypeScript, NestJS, PostgreSQL, Prisma, Redis, Socket.IO, and Yjs CRDTs, it enables multiple users to edit the same document simultaneously—with live cursors, offline/reconnect resynchronization, and durable version history—without overwriting each other's changes.

## 2. Planned Deep-Dive Sections (Populated During Implementation)

- Two-Minute Walkthrough & Architecture Diagram Explanation
- Frontend Questions (Tiptap + Yjs binding, optimistic UI, state management)
- Backend Questions (NestJS modular boundaries, Socket.IO gateway, RBAC guards)
- Database Questions (Prisma transactions, binary CRDT persistence, indexing)
- Networking & Real-Time Questions (WS auth, reconnection, duplicate event idempotency)
- Security Questions (refresh token rotation, workspace isolation, XSS/SQLi)
- Difficult Bugs Encountered & Resolved (linked to `FAILURE_LOG.md`)
- Trade-offs, Scalability Limits & Future Improvements
