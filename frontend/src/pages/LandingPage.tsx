import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Database,
  FileText,
  History,
  Kanban,
  Moon,
  Search,
  ShieldCheck,
  Sun,
  Users,
} from 'lucide-react';
import { SyncSpaceLogo } from '@/components/ui/SyncSpaceLogo';
import { useAuth } from '@/hooks/useAuth';
import { useTheme } from '@/hooks/useTheme';

const CAPABILITIES = [
  {
    icon: FileText,
    title: 'CRDT Simultaneous Editing',
    description:
      'Conflict-free rich-text collaboration built on Yjs binary deltas, Tiptap v3, and live peer carets over authenticated Socket.IO rooms.',
  },
  {
    icon: Kanban,
    title: 'Transactional Kanban Boards',
    description:
      'Drag-and-drop and keyboard task reordering backed by sorted column row locks, gapped 1024 indexing, and expectedVersion conflict detection.',
  },
  {
    icon: Database,
    title: 'Durable Before Acknowledgment',
    description:
      'Bounded 2 ms / 64-update PostgreSQL group commits persist deltas before peer broadcast, preserving 100% tested convergence on reload.',
  },
  {
    icon: Search,
    title: 'Staged PostgreSQL Search',
    description:
      'Generated search_vector GIN full-text indexes paired with conditional pg_trgm typo matching immediately reflect freshly committed edits.',
  },
  {
    icon: ShieldCheck,
    title: 'Live Workspace RBAC',
    description:
      'Argon2id credentials, rotating HttpOnly refresh token families, and live PostgreSQL membership checks across HTTP routes and sockets.',
  },
  {
    icon: History,
    title: 'Generation-Isolated History',
    description:
      'Atomic document version snapshots bump generation epochs on restore so offline or peer tabs resync cleanly instead of re-merging deleted content.',
  },
];

const BENCHMARKS = [
  { label: 'DB write transactions (5-tier collab)', before: '239', after: '23', delta: '-90.4%' },
  { label: 'Sustained 10-editor ack median', before: '642.22 ms', after: '38.59 ms', delta: '-94.0%' },
  { label: 'Search latency @ 1,500 items', before: '155.17 ms', after: '41.20 ms', delta: '-73.4%' },
  { label: 'Initial /login JS transfer (gzip)', before: '318.98 KiB', after: '99.23 KiB', delta: '-68.9%' },
];

export function LandingPage() {
  const { user } = useAuth();
  const { theme, toggleTheme } = useTheme();

  return (
    <div className="flex min-h-screen flex-col bg-[hsl(var(--background))] text-[hsl(var(--foreground))]">
      <header className="sticky top-0 z-30 border-b bg-[hsl(var(--background))]/95 backdrop-blur-xs">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          <Link to="/" aria-label="SyncSpace home" className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))] rounded-md">
            <SyncSpaceLogo />
          </Link>

          <nav aria-label="Primary actions" className="flex items-center gap-2 sm:gap-3">
            <a
              href="#capabilities"
              className="hidden text-sm text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))] sm:inline-block"
            >
              Architecture
            </a>
            <a
              href="#demo"
              className="hidden text-sm text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))] sm:inline-block"
            >
              Demo Setup
            </a>
            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle color theme"
              className="inline-flex h-8 w-8 items-center justify-center rounded-md border bg-[hsl(var(--card))] hover:bg-[hsl(var(--muted))]"
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
            {user ? (
              <Link
                to="/workspaces"
                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[hsl(var(--primary))] px-3 text-xs font-medium text-[hsl(var(--primary-foreground))] hover:opacity-90"
              >
                Open workspaces
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            ) : (
              <>
                <Link
                  to="/login"
                  className="inline-flex h-8 items-center rounded-md border bg-[hsl(var(--card))] px-3 text-xs font-medium hover:bg-[hsl(var(--muted))]"
                >
                  Sign in
                </Link>
                <Link
                  to="/register"
                  className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[hsl(var(--primary))] px-3 text-xs font-medium text-[hsl(var(--primary-foreground))] hover:opacity-90"
                >
                  Get started
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </>
            )}
          </nav>
        </div>
      </header>

      <main className="flex-1">
        {/* Hero */}
        <section className="mx-auto max-w-6xl px-4 pb-14 pt-12 sm:px-6 sm:pt-16">
          <div className="max-w-3xl">
            <p className="inline-flex items-center gap-2 rounded-md border bg-[hsl(var(--muted))]/60 px-2.5 py-1 text-xs font-medium text-[hsl(var(--muted-foreground))]">
              <Users className="h-3.5 w-3.5 text-[hsl(var(--primary))]" />
              Multi-tenant workspaces · Yjs CRDTs · PostgreSQL + Redis
            </p>
            <h1 className="mt-4 text-3xl font-semibold tracking-tight sm:text-5xl sm:leading-[1.12]">
              Real-time collaborative documents and Kanban boards built for engineering depth.
            </h1>
            <p className="mt-4 max-w-2xl text-base leading-relaxed text-[hsl(var(--muted-foreground))]">
              SyncSpace combines simultaneous CRDT document editing, live peer presence,
              concurrency-safe Kanban task workflows, and strict workspace authorization backed by
              PostgreSQL, Redis, and Socket.IO.
            </p>
            <div className="mt-7 flex flex-wrap items-center gap-3">
              <Link
                to={user ? '/workspaces' : '/register'}
                className="inline-flex h-10 items-center gap-2 rounded-md bg-[hsl(var(--primary))] px-4 text-sm font-medium text-[hsl(var(--primary-foreground))] hover:opacity-90"
              >
                {user ? 'Go to workspace' : 'Create an account'}
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                to="/login"
                className="inline-flex h-10 items-center rounded-md border bg-[hsl(var(--card))] px-4 text-sm font-medium hover:bg-[hsl(var(--muted))]"
              >
                Sign in with demo workspace
              </Link>
            </div>
          </div>

          {/* Genuine application screenshots showcase */}
          <div className="mt-12 grid gap-4 md:grid-cols-2">
            <figure className="overflow-hidden rounded-lg border bg-[hsl(var(--card))]">
              <img
                src="/screenshots/collaborative-editor.png"
                alt="SyncSpace collaborative Tiptap and Yjs document editor with live peer presence and saved sync state"
                className="aspect-[16/10] w-full object-cover object-top"
                loading="lazy"
              />
              <figcaption className="border-t px-4 py-2.5 text-xs text-[hsl(var(--muted-foreground))]">
                Real-time Yjs CRDT editor with durable save telemetry, nested document tree, and comments
              </figcaption>
            </figure>
            <figure className="overflow-hidden rounded-lg border bg-[hsl(var(--card))]">
              <img
                src="/screenshots/kanban-board.png"
                alt="SyncSpace Kanban board with five columns, priority badges, and task detail drawer"
                className="aspect-[16/10] w-full object-cover object-top"
                loading="lazy"
              />
              <figcaption className="border-t px-4 py-2.5 text-xs text-[hsl(var(--muted-foreground))]">
                Kanban board with sorted column locking, gapped ordering, and Socket.IO peer synchronization
              </figcaption>
            </figure>
          </div>
        </section>

        {/* Capabilities */}
        <section id="capabilities" className="border-t bg-[hsl(var(--muted))]/30 py-14">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="max-w-2xl">
              <h2 className="text-xl font-semibold tracking-tight sm:text-2xl">
                Engineering guarantees over UI surface
              </h2>
              <p className="mt-2 text-sm text-[hsl(var(--muted-foreground))]">
                Every core workflow pairs interactive UI state with transactional backend validation.
              </p>
            </div>

            <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {CAPABILITIES.map((item) => {
                const Icon = item.icon;
                return (
                  <div
                    key={item.title}
                    className="rounded-lg border bg-[hsl(var(--card))] p-5"
                  >
                    <div className="flex h-8 w-8 items-center justify-center rounded-md border bg-[hsl(var(--muted))]">
                      <Icon className="h-4 w-4 text-[hsl(var(--primary))]" />
                    </div>
                    <h3 className="mt-3 text-sm font-semibold">{item.title}</h3>
                    <p className="mt-1.5 text-xs leading-relaxed text-[hsl(var(--muted-foreground))]">
                      {item.description}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* Measured local benchmarks + Demo setup */}
        <section id="demo" className="border-t py-14">
          <div className="mx-auto grid max-w-6xl gap-8 px-4 sm:px-6 lg:grid-cols-2">
            <div>
              <h2 className="text-lg font-semibold tracking-tight">
                Measured local optimization highlights
              </h2>
              <p className="mt-1.5 text-xs text-[hsl(var(--muted-foreground))]">
                Local Windows 11 / Docker Postgres 16 / Redis 7 loopback benchmarks comparing pre- and
                post-Phase 4 builds. Full methodology, 50-editor caveats, and single-instance scope
                are documented in BENCHMARKS.md.
              </p>
              <div className="mt-4 overflow-hidden rounded-lg border bg-[hsl(var(--card))]">
                <table className="w-full text-left text-xs">
                  <thead className="border-b bg-[hsl(var(--muted))]/60 text-[hsl(var(--muted-foreground))]">
                    <tr>
                      <th className="px-3.5 py-2.5 font-medium">Workload</th>
                      <th className="px-3.5 py-2.5 font-medium">Before</th>
                      <th className="px-3.5 py-2.5 font-medium">After</th>
                      <th className="px-3.5 py-2.5 font-medium">Delta</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {BENCHMARKS.map((row) => (
                      <tr key={row.label}>
                        <td className="px-3.5 py-2.5 font-medium">{row.label}</td>
                        <td className="px-3.5 py-2.5 text-[hsl(var(--muted-foreground))]">
                          {row.before}
                        </td>
                        <td className="px-3.5 py-2.5 font-mono">{row.after}</td>
                        <td className="px-3.5 py-2.5 font-mono font-medium text-emerald-700 dark:text-emerald-400">
                          {row.delta}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="rounded-lg border bg-[hsl(var(--card))] p-6">
              <h2 className="text-lg font-semibold tracking-tight">
                Try the local demonstration workspace
              </h2>
              <p className="mt-1.5 text-xs leading-relaxed text-[hsl(var(--muted-foreground))]">
                Seed the repeatable <strong>Product Engineering Team</strong> workspace with sample
                Yjs documents, Kanban tasks, comments, and four RBAC accounts:
              </p>
              <pre className="mt-4 overflow-x-auto rounded-md border bg-[hsl(var(--muted))]/60 p-3 text-xs">
                <code>node scripts/seed-demo.mjs</code>
              </pre>
              <dl className="mt-4 grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
                <div className="rounded-md border px-3 py-2">
                  <dt className="text-[hsl(var(--muted-foreground))]">OWNER account</dt>
                  <dd className="mt-0.5 font-mono">owner@syncspace.demo</dd>
                </div>
                <div className="rounded-md border px-3 py-2">
                  <dt className="text-[hsl(var(--muted-foreground))]">VIEWER account</dt>
                  <dd className="mt-0.5 font-mono">viewer@syncspace.demo</dd>
                </div>
              </dl>
              <p className="mt-3 text-xs text-[hsl(var(--muted-foreground))]">
                Local demo password: <code className="font-mono">SyncSpaceDemo1!</code> (seed data
                is strictly fictional and isolated from production startup).
              </p>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t bg-[hsl(var(--card))] py-6">
        <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-3 px-4 text-xs text-[hsl(var(--muted-foreground))] sm:flex-row sm:items-center sm:px-6">
          <div className="flex items-center gap-2">
            <SyncSpaceLogo size="sm" />
            <span>· Portfolio full-stack collaborative workspace</span>
          </div>
          <div className="flex items-center gap-4">
            <Link to="/login" className="hover:text-[hsl(var(--foreground))]">
              Sign in
            </Link>
            <Link to="/register" className="hover:text-[hsl(var(--foreground))]">
              Create account
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
