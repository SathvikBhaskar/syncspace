import { useEffect } from 'react';
import { Layers, Plus } from 'lucide-react';
import { useNavigate, useOutletContext } from 'react-router-dom';
import type { WorkspaceOutletContext } from '@/components/AppShell';
import { Button } from '@/components/ui/Button';

export function WorkspacesIndexPage() {
  const { workspaces, loadingWorkspaces, openCreateModal } =
    useOutletContext<WorkspaceOutletContext>();
  const navigate = useNavigate();

  useEffect(() => {
    if (!loadingWorkspaces && workspaces.length > 0) {
      navigate(`/workspaces/${workspaces[0].id}`, { replace: true });
    }
  }, [loadingWorkspaces, workspaces, navigate]);

  if (loadingWorkspaces) {
    return (
      <div className="p-8 text-sm text-[hsl(var(--muted-foreground))]">
        Loading your workspaces...
      </div>
    );
  }

  return (
    <div className="flex min-h-[70vh] items-center justify-center p-6">
      <div className="max-w-md rounded-xl border bg-[hsl(var(--card))] p-8 text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-lg bg-[hsl(var(--muted))]">
          <Layers className="h-6 w-6 text-[hsl(var(--primary))]" />
        </div>
        <h1 className="mt-4 text-lg font-semibold">No workspaces yet</h1>
        <p className="mt-2 text-sm text-[hsl(var(--muted-foreground))]">
          Create your first workspace to invite teammates, manage roles, and organize upcoming
          documents and boards.
        </p>
        <Button className="mt-6" onClick={openCreateModal}>
          <Plus className="h-4 w-4" />
          Create workspace
        </Button>
      </div>
    </div>
  );
}
