import { useEffect, useState } from 'react';
import {
  Activity,
  Bell,
  Calendar,
  FileText,
  Kanban,
  ShieldCheck,
  SquareCheckBig,
  Users,
} from 'lucide-react';
import { Link, useOutletContext, useParams } from 'react-router-dom';
import type { WorkspaceOutletContext } from '@/components/AppShell';
import { Avatar } from '@/components/ui/Avatar';
import { Badge, RoleBadge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { ApiError, apiFetch } from '@/lib/api';
import type { Workspace, WorkspaceDashboardData } from '@/types/api';

export function WorkspaceOverviewPage() {
  const { workspaceId } = useParams();
  const { openCreateModal } = useOutletContext<WorkspaceOutletContext>();

  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [dashboard, setDashboard] = useState<WorkspaceDashboardData | null>(null);
  const [loadedId, setLoadedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loading = Boolean(workspaceId) && loadedId !== workspaceId;

  useEffect(() => {
    if (!workspaceId) return;
    let active = true;

    Promise.all([
      apiFetch<Workspace>(`/workspaces/${workspaceId}`),
      apiFetch<WorkspaceDashboardData>(`/workspaces/${workspaceId}/dashboard`),
    ])
      .then(([wsData, dashData]) => {
        if (!active) return;
        setWorkspace(wsData);
        setDashboard(dashData);
        setError(null);
        setLoadedId(workspaceId);
      })
      .catch((err) => {
        if (!active) return;
        setWorkspace(null);
        setDashboard(null);
        setError(err instanceof ApiError ? err.message : 'Unable to load workspace.');
        setLoadedId(workspaceId);
      });

    return () => {
      active = false;
    };
  }, [workspaceId]);

  if (loading) {
    return (
      <div className="p-6 text-sm text-[hsl(var(--muted-foreground))]">
        Loading workspace dashboard...
      </div>
    );
  }

  if (error || !workspace || !dashboard) {
    return (
      <div className="p-6">
        <div
          role="alert"
          className="rounded-lg border border-red-500/40 bg-red-500/10 p-4 text-sm text-red-700 dark:text-red-300"
        >
          {error ?? 'Workspace not found.'}
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-semibold tracking-tight">{workspace.name}</h1>
            <RoleBadge role={workspace.myRole} />
          </div>
          <p className="mt-1 text-sm text-[hsl(var(--muted-foreground))]">
            {workspace.description || 'Collaborative documents, Kanban boards, and team activity.'}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Link to={`/workspaces/${workspace.id}/boards`}>
            <Button variant="secondary" size="sm">
              <Kanban className="h-3.5 w-3.5" />
              Boards
            </Button>
          </Link>
          <Link to={`/workspaces/${workspace.id}/members`}>
            <Button variant="secondary" size="sm">
              <Users className="h-3.5 w-3.5" />
              Manage team
            </Button>
          </Link>
          <Button size="sm" onClick={openCreateModal}>
            New workspace
          </Button>
        </div>
      </div>

      {/* Real workspace & productivity counts */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border bg-[hsl(var(--card))] p-4">
          <div className="flex items-center gap-2 text-xs text-[hsl(var(--muted-foreground))]">
            <Users className="h-4 w-4" />
            Active members
          </div>
          <p className="mt-2 text-2xl font-semibold">{workspace.memberCount}</p>
        </div>

        <div className="rounded-lg border bg-[hsl(var(--card))] p-4">
          <div className="flex items-center gap-2 text-xs text-[hsl(var(--muted-foreground))]">
            <SquareCheckBig className="h-4 w-4" />
            Tasks (Open / Done)
          </div>
          <p className="mt-2 text-2xl font-semibold">
            {dashboard.taskStats.open} / {dashboard.taskStats.completed}
          </p>
          {dashboard.taskStats.overdue > 0 && (
            <p className="mt-0.5 text-xs text-red-600 dark:text-red-400">
              {dashboard.taskStats.overdue} overdue
            </p>
          )}
        </div>

        <div className="rounded-lg border bg-[hsl(var(--card))] p-4">
          <div className="flex items-center gap-2 text-xs text-[hsl(var(--muted-foreground))]">
            <Bell className="h-4 w-4" />
            Unread notifications
          </div>
          <Link
            to={`/workspaces/${workspace.id}/notifications`}
            className="mt-2 block text-2xl font-semibold hover:underline"
          >
            {dashboard.unreadNotificationsCount}
          </Link>
        </div>

        <div className="rounded-lg border bg-[hsl(var(--card))] p-4">
          <div className="flex items-center gap-2 text-xs text-[hsl(var(--muted-foreground))]">
            <ShieldCheck className="h-4 w-4" />
            Your role
          </div>
          <p className="mt-2 text-2xl font-semibold">{workspace.myRole}</p>
          <p className="mt-0.5 text-xs text-[hsl(var(--muted-foreground))]">
            Slug: <code>{workspace.slug}</code>
          </p>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Recent Documents */}
        <section className="min-w-0 rounded-lg border bg-[hsl(var(--card))] p-4">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <FileText className="h-4 w-4 text-[hsl(var(--primary))]" />
            Recent Documents
          </h2>
          {dashboard.recentDocuments.length === 0 ? (
            <p className="mt-3 text-xs text-[hsl(var(--muted-foreground))]">
              No documents yet. Create one from the sidebar.
            </p>
          ) : (
            <div className="mt-3 divide-y">
              {dashboard.recentDocuments.map((doc) => (
                <Link
                  key={doc.id}
                  to={`/workspaces/${workspace.id}/documents/${doc.id}`}
                  className="flex items-center justify-between gap-3 py-2 text-xs hover:underline"
                >
                  <span className="min-w-0 truncate font-medium">{doc.title}</span>
                  <span className="shrink-0 whitespace-nowrap text-[hsl(var(--muted-foreground))]">
                    {new Date(doc.updatedAt).toLocaleDateString()}
                  </span>
                </Link>
              ))}
            </div>
          )}
        </section>

        {/* Recent Boards */}
        <section className="min-w-0 rounded-lg border bg-[hsl(var(--card))] p-4">
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <Kanban className="h-4 w-4 text-[hsl(var(--primary))]" />
              Kanban Boards
            </h2>
            <Link
              to={`/workspaces/${workspace.id}/boards`}
              className="text-xs text-[hsl(var(--primary))] hover:underline"
            >
              View all
            </Link>
          </div>
          {dashboard.recentBoards.length === 0 ? (
            <p className="mt-3 text-xs text-[hsl(var(--muted-foreground))]">
              No boards yet.
            </p>
          ) : (
            <div className="mt-3 divide-y">
              {dashboard.recentBoards.map((board) => (
                <Link
                  key={board.id}
                  to={`/workspaces/${workspace.id}/boards/${board.id}`}
                  className="flex items-center justify-between py-2 text-xs hover:underline"
                >
                  <span className="truncate font-medium">{board.name}</span>
                  <Badge className="text-[10px]">{board._count.tasks} tasks</Badge>
                </Link>
              ))}
            </div>
          )}
        </section>

        {/* Assigned Tasks */}
        <section className="min-w-0 rounded-lg border bg-[hsl(var(--card))] p-4">
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <SquareCheckBig className="h-4 w-4 text-[hsl(var(--primary))]" />
              Assigned To Me
            </h2>
            <Link
              to={`/workspaces/${workspace.id}/my-tasks`}
              className="text-xs text-[hsl(var(--primary))] hover:underline"
            >
              My tasks
            </Link>
          </div>
          {dashboard.assignedTasks.length === 0 ? (
            <p className="mt-3 text-xs text-[hsl(var(--muted-foreground))]">
              No open tasks assigned to you.
            </p>
          ) : (
            <div className="mt-3 divide-y">
              {dashboard.assignedTasks.map((t) => (
                <Link
                  key={t.id}
                  to={`/workspaces/${workspace.id}/boards/${t.boardId}?task=${t.id}`}
                  className="flex items-center justify-between gap-2 py-2 text-xs hover:underline"
                >
                  <span className="truncate font-medium">{t.title}</span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Badge className="text-[10px]">{t.column.name}</Badge>
                    <Badge className="text-[10px]">{t.priority}</Badge>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </section>

        {/* Upcoming Deadlines */}
        <section className="min-w-0 rounded-lg border bg-[hsl(var(--card))] p-4">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <Calendar className="h-4 w-4 text-[hsl(var(--primary))]" />
            Upcoming Deadlines
          </h2>
          {dashboard.upcomingDeadlines.length === 0 ? (
            <p className="mt-3 text-xs text-[hsl(var(--muted-foreground))]">
              No upcoming task deadlines.
            </p>
          ) : (
            <div className="mt-3 divide-y">
              {dashboard.upcomingDeadlines.map((t) => (
                <Link
                  key={t.id}
                  to={`/workspaces/${workspace.id}/boards/${t.boardId}?task=${t.id}`}
                  className="flex items-center justify-between gap-2 py-2 text-xs hover:underline"
                >
                  <span className="truncate font-medium">{t.title}</span>
                  <span className="shrink-0 text-[hsl(var(--muted-foreground))]">
                    {t.dueDate ? new Date(t.dueDate).toLocaleDateString() : ''}
                  </span>
                </Link>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Recent Workspace Activity */}
      <section className="rounded-lg border bg-[hsl(var(--card))] p-4">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <Activity className="h-4 w-4 text-[hsl(var(--primary))]" />
            Recent Activity
          </h2>
          <Link
            to={`/workspaces/${workspace.id}/activity`}
            className="text-xs text-[hsl(var(--primary))] hover:underline"
          >
            Full history
          </Link>
        </div>
        {dashboard.recentActivity.length === 0 ? (
          <p className="mt-3 text-xs text-[hsl(var(--muted-foreground))]">
            No activity recorded yet.
          </p>
        ) : (
          <div className="mt-3 divide-y">
            {dashboard.recentActivity.map((item) => (
              <div key={item.id} className="flex items-center justify-between gap-3 py-2 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <Avatar
                    name={item.actor?.name ?? 'System'}
                    color={item.actor?.avatarColor ?? '#64748b'}
                    size="sm"
                  />
                  <span className="truncate">
                    <strong>{item.actor?.name ?? 'System'}</strong> · {item.action} (
                    {item.entityType})
                  </span>
                </div>
                <span className="shrink-0 text-[hsl(var(--muted-foreground))]">
                  {new Date(item.createdAt).toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
