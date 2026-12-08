import { useEffect, useState } from 'react';
import { Calendar, CheckCircle2, Circle, Kanban } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { Badge } from '@/components/ui/Badge';
import { ApiError, apiFetch } from '@/lib/api';
import type { TaskItem } from '@/types/api';

export function MyTasksPage() {
  const { workspaceId } = useParams();
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loading = Boolean(workspaceId) && loadedKey !== workspaceId;

  useEffect(() => {
    if (!workspaceId) return;
    let active = true;
    apiFetch<TaskItem[]>(`/workspaces/${workspaceId}/tasks/mine`)
      .then((data) => {
        if (!active) return;
        setTasks(data);
        setError(null);
        setLoadedKey(workspaceId);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof ApiError ? err.message : 'Unable to load assigned tasks');
        setLoadedKey(workspaceId);
      });
    return () => {
      active = false;
    };
  }, [workspaceId]);

  return (
    <div className="mx-auto max-w-4xl space-y-6 p-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">My Tasks</h1>
        <p className="mt-1 text-sm text-[hsl(var(--muted-foreground))]">
          Active tasks assigned to you across boards in this workspace.
        </p>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-500/40 bg-red-500/10 p-4 text-sm text-red-700 dark:text-red-300"
        >
          {error}
        </div>
      )}

      {loading ? (
        <p className="text-sm text-[hsl(var(--muted-foreground))]">Loading tasks...</p>
      ) : tasks.length === 0 ? (
        <div className="rounded-lg border border-dashed p-10 text-center">
          <Kanban className="mx-auto h-8 w-8 text-[hsl(var(--muted-foreground))]" />
          <p className="mt-2 text-sm font-medium">No tasks assigned to you yet</p>
        </div>
      ) : (
        <div className="divide-y rounded-lg border bg-[hsl(var(--card))]">
          {tasks.map((task) => (
            <Link
              key={task.id}
              to={`/workspaces/${task.workspaceId}/boards/${task.boardId}?task=${task.id}`}
              className="flex items-center justify-between gap-4 px-4 py-3 hover:bg-[hsl(var(--muted))] transition-colors"
            >
              <div className="flex items-center gap-3 min-w-0">
                {task.completedAt ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
                ) : (
                  <Circle className="h-4 w-4 shrink-0 text-[hsl(var(--muted-foreground))]" />
                )}
                <div className="min-w-0">
                  <p
                    className={`truncate text-sm font-medium ${
                      task.completedAt ? 'line-through text-[hsl(var(--muted-foreground))]' : ''
                    }`}
                  >
                    {task.title}
                  </p>
                  <p className="mt-0.5 text-xs text-[hsl(var(--muted-foreground))]">
                    {task.board?.name} · {task.column?.name}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Badge>{task.priority}</Badge>
                {task.dueDate && (
                  <span className="inline-flex items-center gap-1 text-xs text-[hsl(var(--muted-foreground))]">
                    <Calendar className="h-3.5 w-3.5" />
                    {new Date(task.dueDate).toLocaleDateString()}
                  </span>
                )}
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
