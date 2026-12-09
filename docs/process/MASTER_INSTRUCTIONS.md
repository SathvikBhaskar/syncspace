# SyncSpace — Master Development Plan & Instructions

## Part A — Project Overview & Vision

**Project 1 — SyncSpace**  
A real-time collaborative workspace for teams.

- **Difficulty:** 7/10
- **Category:** Full-stack development
- **Estimated development time:** 3–4 weeks
- **Development budget:** ₹0 for local development

### 1. Project Vision

Build a collaborative platform combining selected features of Notion, Google Docs, and Trello, without attempting to replicate all three products.

Users can create workspaces, invite teammates, collaborate on documents simultaneously, assign tasks, and track project progress.

The focus is on genuine technical implementation rather than just an attractive UI.

### 2. Design Direction

- Workspace dashboard (Linear-style clean workspace overview)
- Live document editor (distraction-free rich text editor with live collaborators & cursors)
- Project task board (Kanban task board with columns, priorities, assignees)
- Team management (roles and permissions dashboard)

### 3. Finalized Tech Stack

| Component | Technology |
| :--- | :--- |
| Frontend | React, TypeScript, Vite |
| Styling | Tailwind CSS, shadcn/ui |
| Backend | Node.js, NestJS |
| Database | PostgreSQL |
| ORM | Prisma |
| Real-time communication | WebSockets, Socket.IO |
| Conflict resolution | Yjs (CRDT) |
| Document editor | Tiptap |
| Cache and presence | Redis |
| Authentication | JWT, refresh tokens |
| API documentation | Swagger (OpenAPI) |
| Testing | Jest, Playwright |
| Containerization | Docker, Docker Compose |
| CI/CD | GitHub Actions |

### 4. Features & Priority

| Feature | Difficulty | Priority |
| :--- | :--- | :--- |
| Registration and login | 4/10 | Essential |
| Workspace management | 4/10 | Essential |
| Team invitations | 5/10 | Essential |
| Role-based permissions | 6/10 | Essential |
| Rich text editor | 5/10 | Essential |
| Simultaneous document editing | 8/10 | Essential |
| Live user cursors | 7/10 | Essential |
| Online user presence | 6/10 | Essential |
| Kanban task board | 5/10 | Essential |
| Document version history | 7/10 | Essential |
| Comments and mentions | 6/10 | Essential |
| Notifications | 6/10 | Essential |
| Global search | 5/10 | Secondary |
| File attachments | 5/10 | Secondary |
| Activity analytics | 6/10 | Secondary |
| Dark and light themes | 3/10 | Secondary |
| Offline editing | 8/10 | Optional |

### 5. Development Roadmap Phases

- **Phase 1 — Foundation (Days 1–4):** Initialize frontend and backend; configure PostgreSQL and Redis; implement authentication; design database schema; create workspace and member management.
- **Phase 2 — Real-time collaboration (Days 5–10):** Integrate Tiptap editor; implement Yjs synchronization; add WebSocket authentication; implement live cursors and presence; test simultaneous editing and conflict resolution.
- **Phase 3 — Productivity features (Days 11–16):** Build Kanban task board; implement comments and mentions; add notifications; implement document version history; build search and activity logs.
- **Phase 4 — Professional polish (Days 17–21):** Improve frontend design and responsiveness; implement unit and integration tests; test concurrent users and reconnections; configure Docker and CI/CD; prepare README, architecture diagrams, and demo.

### 6. Development Constraints

- Keep this project completely separate from existing AI/ML projects.
- Avoid unnecessary AI integrations.
- Use professional Conventional Commits and ensure the repository is recruiter-presentable.
- Never invent performance metrics; benchmark actual implementation before citing numbers.

---

## Part B — SyncSpace Master Development Instructions

### 1. Project objective

Develop SyncSpace, a professional real-time collaborative workspace, as a portfolio-grade full-stack software engineering project.

The application must demonstrate practical knowledge of frontend development, backend engineering, database design, concurrent editing, real-time communication, security, testing and deployment.

The project must not be treated as a simple CRUD application or a UI demonstration.

### 2. Mandatory technology stack

- Frontend: React, TypeScript, Vite
- Styling: Tailwind CSS, shadcn/ui
- Backend: Node.js, NestJS
- Database: PostgreSQL
- ORM: Prisma
- Real-time communication: WebSockets
- Collaborative editing: Yjs, Tiptap
- Caching and presence: Redis
- Authentication: JWT and refresh tokens
- API documentation: Swagger/OpenAPI
- Testing: Jest, Playwright
- Infrastructure: Docker, Docker Compose
- CI/CD: GitHub Actions

Any changes to this stack must be justified and recorded before implementation. Avoid unnecessary dependencies and services.

### 3. Mandatory project documentation

Create and maintain the following documentation throughout development. Documentation must reflect actual implementation, not intended or assumed results.

#### ROADMAP.md
Maintain a complete project roadmap containing:
- Project objectives and scope.
- Development phases.
- Features planned for each phase.
- Individual development tasks with unique IDs.
- Task dependencies.
- Current status of every task.
- Start and completion dates.
- Acceptance criteria.
- Pending work.
- Known blockers.
- Reasons for changes in scope.
- Next planned action.

Update this file before beginning and after completing every meaningful development task.

Use the following statuses: `PLANNED`, `IN PROGRESS`, `BLOCKED`, `IMPLEMENTED`, `VERIFIED`, `DEFERRED`. Never mark a feature as `VERIFIED` without actually testing it.

#### DEVELOPMENT_LOG.md
Maintain a chronological record of all development activities. For every meaningful development task, record: Date and time, Task ID, Objective, Files created or modified, Implementation details, Reason for the implementation approach, Commands executed where relevant, Tests performed, Actual results, Remaining concerns, Next action. Do not log secrets, credentials, access tokens or sensitive user data.

#### FAILURE_LOG.md
Record every meaningful implementation failure, bug, failed test, unexpected behavior and unsuccessful technical approach (Unique issue ID, Related task ID, Date identified, Expected behavior, Actual behavior, Error messages or relevant sanitized logs, Steps to reproduce, Initial hypotheses, Investigation performed, Root cause if established, Alternative solutions considered, Fix implemented, Verification results, Regression tests added, Current resolution status, Lessons learned). Never delete previous failure records simply because a problem was solved. Do not present an unverified hypothesis as an established root cause.

#### ARCHITECTURE.md
Maintain the current system architecture (High-level system diagram, Component responsibilities, Frontend architecture, Backend module architecture, Database architecture, Authentication flow, WebSocket connection lifecycle, Collaborative editing architecture, Data flow, Caching strategy, Deployment architecture, Security boundaries, Scalability considerations, Known architectural limitations). Use Mermaid diagrams where appropriate.

#### DECISIONS/
Maintain Architecture Decision Records (ADRs). For every significant technical decision, create a numbered Markdown file (`ADR-001-...md`, etc.) containing: Context and problem, Available alternatives, Selected solution, Reason for selection, Advantages, Disadvantages, Trade-offs, Consequences, Conditions under which the decision should be reconsidered. Do not retroactively invent decisions.

#### DATABASE_DESIGN.md
Document: Entity relationship diagrams, Tables and relationships, Primary and foreign keys, Indexes, Constraints, Normalization decisions, Transaction boundaries, Migration strategy, Data deletion behavior, Multi-tenant workspace isolation, Backup and recovery considerations. Update this file whenever the database schema changes.

#### API_REFERENCE.md
Document: Available endpoints, HTTP methods, Authentication requirements, Request and response formats, Validation rules, Expected status codes, Error responses, WebSocket events, Event payloads, Authorization requirements. Keep documentation synchronized with the implementation and generated OpenAPI specification.

#### TEST_REPORT.md
Maintain actual testing records (Test ID, Related feature, Test type, Expected behavior, Actual behavior, Pass/fail/skipped status, Test environment, Commands used to execute tests, Known coverage gaps, Regression testing results). Categories: Unit, Integration, E2E, Authentication, Authorization, Concurrent editing, Reconnection, Database consistency, Input validation. Never claim that tests passed unless they were actually executed successfully.

#### BENCHMARKS.md
Record genuine performance measurements (REST API response latency, WebSocket message latency, Concurrent connected users, Concurrent document editors, Document synchronization latency, Database query performance, Memory consumption, CPU utilization, Redis caching performance, Reconnection and synchronization behavior) along with hardware/OS, software versions, test configuration, workload, repetitions, methodology, raw results, observed limitations. Never fabricate performance numbers.

#### SECURITY.md
Document: Threat model, Authentication strategy, Authorization rules, Workspace isolation, Password hashing, Token expiration and rotation, WebSocket authentication, Rate limiting, Input sanitization, Cross-site scripting prevention, SQL injection prevention, CORS configuration, CSRF protections where applicable, Dependency vulnerabilities, Secret management, Security testing, Known unresolved risks.

#### TECHNICAL_DEBT.md
Track shortcuts and limitations introduced during development (Description, Reason introduced, Impact, Severity, Proposed improvement, Priority, Resolution status). Do not silently leave temporary workarounds in the codebase.

#### LEARNING_LOG.md
Maintain a student-friendly explanation of all important technical concepts encountered during development (What it is, Why it exists, Why SyncSpace requires it, How it works internally, How it is implemented in this project, Alternative approaches, Important trade-offs, Relevant source files, Common mistakes). Must cover CRDTs, WebSockets, concurrency, eventual consistency, Redis, transactions, database indexing, JWT, refresh tokens, role-based authorization, Docker, and CI/CD.

#### INTERVIEW_PREPARATION.md
Generate interview preparation material based on the actual codebase (30s/2m explanations, detailed architecture, frontend/backend/database/networking/security/system design questions, difficult bugs encountered and solved, performance improvements, design trade-offs, scalability limitations, future improvements). Every answer must correspond to the actual implementation.

#### FEATURE_MATRIX.md
Maintain a feature verification matrix (Feature ID, Feature description, Frontend/Backend/Database/Security/Testing/Documentation/Acceptance statuses). A feature is complete only when all applicable components are verified.

#### CHANGELOG.md
Maintain a versioned record of meaningful releases (`Added`, `Changed`, `Fixed`, `Security`, `Deprecated`, `Removed`), using semantic versioning.

#### DEPLOYMENT.md
Document reproducible local installation, dependencies, env vars, DB setup, Redis setup, Docker config, migration commands, dev/build/test/deploy commands, troubleshooting, rollback.

#### PROJECT_STATUS.md
Maintain a concise handover document (Current phase, Last completed task, Last verified functionality, Latest relevant commit, Current blockers, Known issues, Startup commands, Latest test results, Important file locations, Next exact task). Update before ending every development session.

#### REFERENCES.md
Record important external references, official documentation, research material, third-party libraries, and relevant licenses.

### 4. Git and version control rules
- Initialize a dedicated Git repository. Keep separate from all other projects.
- Meaningful, atomic Conventional Commits. Do not mix unrelated changes or commit broken functionality as completed.
- Never commit secrets, credentials, database dumps, private info, build artifacts, dependency directories, or unnecessary logs.
- Maintain `.gitignore` and `.env.example`.
- Preserve genuine commit history; do not fabricate dates/authorship, rewrite history, force-push, or publish without authorization.
- Do not include assistant-specific promotional boilerplate in project files.

### 5. Development workflow
Before implementing a feature: Read `PROJECT_STATUS.md` and `ROADMAP.md`, identify task & dependencies, establish acceptance criteria, inspect relevant existing code, determine implementation approach, update `ROADMAP.md`.
During implementation: Incremental changes, consistent standards, error/edge-case handling, tests, record meaningful failures, update technical documentation.
After implementation: Lint & formatting checks, TypeScript type checks, execute tests, manual verification where necessary, check authz/security, update documentation & `FEATURE_MATRIX.md`, create atomic Git commit, update `PROJECT_STATUS.md`.

### 6. Code quality requirements
Strict TypeScript; avoid unnecessary `any`; separation of concerns; SOLID where beneficial; modular architecture; avoid overengineering; descriptive names; keep controllers, services, and data-access responsibilities separate; validate all untrusted inputs; consistent error handling; no duplicated business logic; database transactions for atomicity; comments explain *why*; remove abandoned code; never suppress TypeScript errors or failing tests to force a build.

### 7. Security requirements
No hardcoded secrets; secure password hashing; backend authorization enforcement; multi-tenant workspace isolation; WebSocket connection & document-room membership validation; authorization checks on collaborative updates; revoke/revalidate access on permission changes; rich text sanitization; rate limiting on auth endpoints; secure env config & production defaults; established crypto libraries; dependency vulnerability checks.

### 8. Real-time collaboration requirements
Verify: 2+ simultaneous editors; no overwriting; state convergence; live cursors & presence; reconnect & resync; duplicate messages do not corrupt state; durable persistence; server restarts do not lose acknowledged edits; unauthorized users blocked from rooms; read-only users cannot edit; version restoration without corrupting collaborative state. Distinguish SyncSpace logic from Yjs library internals.

### 9. UI/UX requirements
Consistent design system; dark and light themes; responsive layouts; accessible controls & keyboard navigation; loading/empty/error states; confirmation dialogs for destructive actions; restrained transitions; genuine application data; no non-functional buttons or fake stats; clear distinction between seeded demo data and real activity; end-to-end working workflows.

### 10. Testing and acceptance requirements
Prioritize testing: concurrent editing, workspace isolation, permission escalation, expired tokens, invalid requests, duplicate WebSocket events, network interruptions, server restarts, DB failures, simultaneous task modifications, version restoration. Never disable failing tests without justification; never replace real integration tests with mocks just to pass.

### 11. Cost and dependency constraints
Zero additional expenditure; prefer open-source libraries; no paid APIs/services/cloud without authorization; local dev resources; check licenses; do not modify unrelated projects/system configs unnecessarily; ask permission before destructive operations, paid actions, external publishing, or exposing private services.

### 12. Autonomy requirements
Proceed independently with routine engineering decisions within approved scope. Ask only when access is unavailable, major architectural change is needed, destructive op, paid service, external publishing, or unresolvable blocker. Never claim an unperformed action.

### 13. Final deliverables & Quality Gate
Deliver full-stack app, Postgres schema/migrations, Redis integration, real-time collab, auth/authz, workspace/team management, Kanban board, version history, comments & notifications, automated tests, Docker setup, CI/CD, API docs, architecture diagrams, genuine benchmarks, complete engineering docs, README, license (subject to owner approval), screenshots/demo instructions, interview prep, and `FINAL_REPORT.md` after full audit.
