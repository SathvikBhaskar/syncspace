import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate, useOutletContext, useParams } from 'react-router-dom';
import type { WorkspaceOutletContext } from '@/components/AppShell';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Input } from '@/components/ui/Input';
import { useToast } from '@/hooks/useToast';
import { ApiError, apiFetch } from '@/lib/api';
import type { Workspace } from '@/types/api';

export function WorkspaceSettingsPage() {
  const { workspaceId } = useParams();
  const { reloadWorkspaces } = useOutletContext<WorkspaceOutletContext>();
  const { pushToast } = useToast();
  const navigate = useNavigate();

  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [loadedId, setLoadedId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const loading = Boolean(workspaceId) && loadedId !== workspaceId;

  useEffect(() => {
    if (!workspaceId) return;
    let active = true;

    apiFetch<Workspace>(`/workspaces/${workspaceId}`)
      .then((ws) => {
        if (!active) return;
        setWorkspace(ws);
        setName(ws.name);
        setDescription(ws.description ?? '');
        setError(null);
        setLoadedId(workspaceId);
      })
      .catch((err) => {
        if (active) {
          setWorkspace(null);
          setError(err instanceof ApiError ? err.message : 'Unable to load settings.');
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
        Loading settings...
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

  const canEdit = workspace.myRole === 'OWNER' || workspace.myRole === 'ADMIN';
  const isOwner = workspace.myRole === 'OWNER';

  const handleSave = async (event: FormEvent) => {
    event.preventDefault();
    if (!workspaceId || !canEdit) return;
    if (name.trim().length < 2) {
      pushToast('Workspace name must be at least 2 characters', 'error');
      return;
    }

    setSaving(true);
    try {
      const updated = await apiFetch<Workspace>(`/workspaces/${workspaceId}`, {
        method: 'PATCH',
        body: {
          name: name.trim(),
          description: description.trim() === '' ? null : description.trim(),
        },
      });
      setWorkspace(updated);
      await reloadWorkspaces();
      pushToast('Workspace settings saved', 'success');
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Failed to save settings', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!workspaceId || !isOwner) return;
    try {
      await apiFetch(`/workspaces/${workspaceId}`, { method: 'DELETE' });
      pushToast(`Deleted workspace "${workspace.name}"`, 'success');
      await reloadWorkspaces();
      navigate('/workspaces', { replace: true });
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Unable to delete workspace', 'error');
    }
  };

  return (
    <div className="mx-auto max-w-2xl space-y-6 p-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Workspace Settings</h1>
        <p className="mt-1 text-sm text-[hsl(var(--muted-foreground))]">
          Configure workspace metadata and administrative controls.
        </p>
      </div>

      <section className="rounded-lg border bg-[hsl(var(--card))] p-6">
        {!canEdit && (
          <div className="mb-4 rounded-md border bg-[hsl(var(--muted))] px-3 py-2 text-xs text-[hsl(var(--muted-foreground))]">
            You hold the <strong>{workspace.myRole}</strong> role. Only OWNER or ADMIN members can
            modify workspace settings.
          </div>
        )}

        <form onSubmit={(e) => void handleSave(e)} className="space-y-4">
          <Input
            label="Workspace name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            disabled={!canEdit}
            required
          />

          <div className="space-y-1.5">
            <label htmlFor="ws-settings-desc" className="block text-sm font-medium">
              Description
            </label>
            <textarea
              id="ws-settings-desc"
              rows={3}
              maxLength={500}
              disabled={!canEdit}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full rounded-md border bg-[hsl(var(--background))] px-3 py-2 text-sm disabled:cursor-not-allowed disabled:opacity-50"
            />
          </div>

          {canEdit && (
            <div className="flex justify-end">
              <Button type="submit" loading={saving}>
                Save changes
              </Button>
            </div>
          )}
        </form>
      </section>

      {isOwner && (
        <section className="rounded-lg border border-red-500/40 bg-[hsl(var(--card))] p-6">
          <h2 className="text-base font-semibold text-red-600 dark:text-red-400">
            Danger zone
          </h2>
          <p className="mt-1 text-xs text-[hsl(var(--muted-foreground))]">
            Permanently delete this workspace and all memberships, invitations, and associated data.
          </p>
          <div className="mt-4">
            <Button variant="danger" onClick={() => setDeleteOpen(true)}>
              Delete workspace
            </Button>
          </div>
        </section>
      )}

      <ConfirmDialog
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        onConfirm={handleDelete}
        title="Delete workspace permanently?"
        description={`This action cannot be undone. All data in "${workspace.name}" will be removed.`}
        confirmLabel="Delete workspace"
        requireTypedMatch={workspace.name}
      />
    </div>
  );
}
