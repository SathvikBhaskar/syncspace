import { useEffect, useState } from 'react';
import { Layers, Moon, Sun } from 'lucide-react';

type HealthState =
  | { status: 'loading' }
  | { status: 'ok'; database: string; redis: string }
  | { status: 'error'; message: string };

const API_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:3000/api/v1';

export function App() {
  const [dark, setDark] = useState<boolean>(() => {
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
  });
  const [health, setHealth] = useState<HealthState>({ status: 'loading' });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
  }, [dark]);

  useEffect(() => {
    let active = true;
    fetch(`${API_URL}/health`)
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as {
          services?: { database?: string; redis?: string };
        };
        if (active) {
          setHealth({
            status: 'ok',
            database: data.services?.database ?? 'unknown',
            redis: data.services?.redis ?? 'unknown',
          });
        }
      })
      .catch((err: unknown) => {
        if (active) {
          setHealth({
            status: 'error',
            message: err instanceof Error ? err.message : 'Backend unreachable',
          });
        }
      });

    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="min-h-screen bg-[hsl(var(--background))] text-[hsl(var(--foreground))]">
      <header className="border-b px-6 py-3 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-md bg-[hsl(var(--primary))] text-[hsl(var(--primary-foreground))]">
            <Layers className="h-4 w-4" />
          </div>
          <span className="font-semibold tracking-tight">SyncSpace</span>
          <span className="rounded-full border px-2 py-0.5 text-xs text-[hsl(var(--muted-foreground))]">
            Phase 1 Foundation
          </span>
        </div>

        <button
          type="button"
          onClick={() => setDark((prev) => !prev)}
          aria-label="Toggle color theme"
          className="inline-flex h-8 w-8 items-center justify-center rounded-md border hover:bg-[hsl(var(--muted))] transition-colors"
        >
          {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
        </button>
      </header>

      <main className="mx-auto max-w-3xl px-6 py-16">
        <h1 className="text-3xl font-semibold tracking-tight">
          Real-Time Collaborative Workspace
        </h1>
        <p className="mt-3 text-sm text-[hsl(var(--muted-foreground))]">
          Workspace shell initialized. Authentication, workspace RBAC, Yjs collaborative
          documents, and Kanban boards will be wired into this client during Phases 1–3.
        </p>

        <section className="mt-8 rounded-lg border bg-[hsl(var(--card))] p-5">
          <h2 className="text-sm font-medium">Backend Connectivity</h2>
          <div className="mt-3 text-sm">
            {health.status === 'loading' && (
              <span className="text-[hsl(var(--muted-foreground))]">
                Checking {API_URL}/health...
              </span>
            )}
            {health.status === 'ok' && (
              <div className="flex flex-wrap gap-4">
                <span>
                  API: <strong className="text-emerald-600 dark:text-emerald-400">connected</strong>
                </span>
                <span>
                  PostgreSQL: <strong>{health.database}</strong>
                </span>
                <span>
                  Redis: <strong>{health.redis}</strong>
                </span>
              </div>
            )}
            {health.status === 'error' && (
              <span className="text-[hsl(var(--destructive))]">
                Backend not connected ({health.message}). Start the NestJS API on port 3000 to verify.
              </span>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}

export default App;
