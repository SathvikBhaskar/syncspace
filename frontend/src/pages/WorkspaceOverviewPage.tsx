import { useEffect, useState } from 'react';
import { Calendar, Settings, ShieldCheck, Users } from 'lucide-react';
import { Link, useOutletContext, useParams } from 'react-router-dom';
import type { WorkspaceOutletContext } from '@/components/AppShell';
import { RoleBadge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { ApiError, apiFetch } from '@/lib/api';
import type { Workspace } from '@/types/api';

export function WorkspaceOverviewPage() {
  const { workspaceId } = useParams();
  const { openCreateModal } = useOutletContext<WorkspaceOutletContext>();

  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [loadedId, setLoadedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loading = Boolean(workspaceId) && loadedId !== workspaceId;

  useEffect(() => {
    if (!workspaceId) return;
    let active = true;

    apiFetch<Workspace>(`/workspaces/${workspaceId}`)
      .then((data) => {
        if (active) {
          setWorkspace(data);
          setError(null);
          setLoadedId(workspaceId);
        }
      })
      .catch((err) => {
        if (active) {
          setWorkspace(null);
          setError(err instanceof ApiError ? err.message : 'Unable to load workspace.');
          setLoadedId(workspaceId);
        }
      });

    return () => {
      active = false;
    };
  }, [workspaceId]);

  if (loading) {
    return (
      <div className="p-6 text-sm text-[hsl(var(--muted-foreground))]">
        Loading workspace details...
      </div>
    );
  }

  if (error || !workspace) {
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
    <div className="mx-auto max-w-4xl space-y-6 p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-semibold tracking-tight">{workspace.name}</h1>
            <RoleBadge role={workspace.myRole} />
          </div>
          <p className="mt-1 text-sm text-[hsl(var(--muted-foreground))]">
            {workspace.description || 'No workspace description set yet.'}
          </p>
        </div>

        <div className="flex gap-2">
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

      {/* Real workspace facts (no fabricated metrics) */}
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-lg border bg-[hsl(var(--card))] p-4">
          <div className="flex items-center gap-2 text-xs text-[hsl(var(--muted-foreground))]">
            <Users className="h-4 w-4" />
            Active members
          </div>
          <p className="mt-2 text-2xl font-semibold">{workspace.memberCount}</p>
        </div>

        <div className="rounded-lg border bg-[hsl(var(--card))] p-4">
          <div className="flex items-center gap-2 text-xs text-[hsl(var(--muted-foreground))]">
            <ShieldCheck className="h-4 w-4" />
            Your role
          </div>
          <p className="mt-2 text-2xl font-semibold">{workspace.myRole}</p>
        </div>

        <div className="rounded-lg border bg-[hsl(var(--card))] p-4">
          <div className="flex items-center gap-2 text-xs text-[hsl(var(--muted-foreground))]">
            <Calendar className="h-4 w-4" />
            Created
          </div>
          <p className="mt-2 text-sm font-medium">
            {new Date(workspace.createdAt).toLocaleDateString()}
          </p>
          <p className="mt-0.5 text-xs text-[hsl(var(--muted-foreground))]">
            Slug: <code>{workspace.slug}</code>
          </p>
        </div>
      </div>

      <section className="rounded-lg border bg-[hsl(var(--card))] p-5">
        <h2 className="text-sm font-semibold">Available Phase 1 Workflows</h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <Link
            to={`/workspaces/${workspace.id}/members`}
            className="rounded-md border p-3.5 hover:bg-[hsl(var(--muted))] transition-colors"
          >
            <div className="flex items-center gap-2 text-sm font-medium">
              <Users className="h-4 w-4 text-[hsl(var(--primary))]" />
              Members & Invitations
            </div>
            <p className="mt-1 text-xs text-[hsl(var(--muted-foreground))]">
              View teammates, generate copyable invitation links, update roles, or transfer ownership.
            </p>
          </Link>

          <Link
            to={`/workspaces/${workspace.id}/settings`}
            className="rounded-md border p-3.5 hover:bg-[hsl(var(--muted))] transition-colors"
          >
            <div className="flex items-center gap-2 text-sm font-medium">
              <Settings className="h-4 w-4 text-[hsl(var(--primary))]" />
              Workspace Settings
            </div>
            <p className="mt-1 text-xs text-[hsl(var(--muted-foreground))]">
              Rename workspace, update description, or delete an owned workspace.
            </p>
          </Link>
        </div>
      </section>
    </div>
  );
}
