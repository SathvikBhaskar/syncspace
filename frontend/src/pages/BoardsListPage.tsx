import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Archive, Kanban, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { Link, useOutletContext, useParams } from 'react-router-dom';
import type { WorkspaceOutletContext } from '@/components/AppShell';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { useToast } from '@/hooks/useToast';
import { ApiError, apiFetch } from '@/lib/api';
import type { BoardSummary } from '@/types/api';

export function BoardsListPage() {
  const { workspaceId } = useParams();
  const { activeWorkspace } = useOutletContext<WorkspaceOutletContext>();
  const { pushToast } = useToast();

  const [boards, setBoards] = useState<BoardSummary[]>([]);
  const [includeArchived, setIncludeArchived] = useState(false);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const queryKey = workspaceId ? `${workspaceId}:${String(includeArchived)}` : null;
  const loading = Boolean(queryKey) && loadedKey !== queryKey;

  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [creating, setCreating] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<BoardSummary | null>(null);

  const myRole = activeWorkspace?.myRole ?? 'VIEWER';
  const canWrite = myRole === 'OWNER' || myRole === 'ADMIN' || myRole === 'EDITOR';
  const canDelete = myRole === 'OWNER' || myRole === 'ADMIN';

  const loadBoards = useCallback(async () => {
    if (!workspaceId || !queryKey) return;
    try {
      const data = await apiFetch<BoardSummary[]>(
        `/workspaces/${workspaceId}/boards?includeArchived=${String(includeArchived)}`,
      );
      setBoards(data);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load boards');
    } finally {
      setLoadedKey(queryKey);
    }
  }, [workspaceId, includeArchived, queryKey]);

  useEffect(() => {
    if (!workspaceId || !queryKey) return;
    let active = true;
    apiFetch<BoardSummary[]>(
      `/workspaces/${workspaceId}/boards?includeArchived=${String(includeArchived)}`,
    )
      .then((data) => {
        if (!active) return;
        setBoards(data);
        setError(null);
        setLoadedKey(queryKey);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof ApiError ? err.message : 'Unable to load boards');
        setLoadedKey(queryKey);
      });
    return () => {
      active = false;
    };
  }, [workspaceId, includeArchived, queryKey]);

  const handleCreate = async (event: FormEvent) => {
    event.preventDefault();
    if (!workspaceId || !name.trim() || !canWrite) return;
    setCreating(true);
    try {
      const created = await apiFetch<BoardSummary>(
        `/workspaces/${workspaceId}/boards`,
        {
          method: 'POST',
          body: {
            name: name.trim(),
            description: description.trim() || undefined,
          },
        },
      );
      setBoards((prev) => [created, ...prev]);
      setCreateOpen(false);
      setName('');
      setDescription('');
      pushToast(`Board "${created.name}" created`, 'success');
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Unable to create board', 'error');
    } finally {
      setCreating(false);
    }
  };

  const handleToggleArchive = async (board: BoardSummary) => {
    const endpoint = board.isArchived
      ? `/boards/${board.id}/restore`
      : `/boards/${board.id}/archive`;
    try {
      await apiFetch(endpoint, { method: 'POST' });
      await loadBoards();
      pushToast(board.isArchived ? 'Board restored' : 'Board archived', 'info');
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Action failed', 'error');
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await apiFetch(`/boards/${deleteTarget.id}`, { method: 'DELETE' });
      setBoards((prev) => prev.filter((b) => b.id !== deleteTarget.id));
      pushToast(`Deleted "${deleteTarget.name}"`, 'info');
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Unable to delete board', 'error');
    } finally {
      setDeleteTarget(null);
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Kanban Boards</h1>
          <p className="mt-1 text-sm text-[hsl(var(--muted-foreground))]">
            Organize sprint columns, track priorities, and collaborate on tasks in real time.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => setIncludeArchived((v) => !v)}
          >
            {includeArchived ? 'Hide archived' : 'Show archived'}
          </Button>
          {canWrite && (
            <Button type="button" size="sm" onClick={() => setCreateOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              New board
            </Button>
          )}
        </div>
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
        <p className="text-sm text-[hsl(var(--muted-foreground))]">Loading boards...</p>
      ) : boards.length === 0 ? (
        <div className="rounded-lg border border-dashed p-10 text-center">
          <Kanban className="mx-auto h-8 w-8 text-[hsl(var(--muted-foreground))]" />
          <p className="mt-2 text-sm font-medium">No Kanban boards yet</p>
          <p className="mt-1 text-xs text-[hsl(var(--muted-foreground))]">
            {canWrite
              ? 'Create a board to start organizing columns and team tasks.'
              : 'Ask an Editor or Admin to create the first board.'}
          </p>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {boards.map((board) => (
            <div
              key={board.id}
              className="flex flex-col justify-between rounded-lg border bg-[hsl(var(--card))] p-4 shadow-sm"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <Link
                    to={`/workspaces/${board.workspaceId}/boards/${board.id}`}
                    className="font-semibold hover:underline"
                  >
                    {board.name}
                  </Link>
                  {board.isArchived && <Badge>Archived</Badge>}
                </div>
                <p className="mt-1 text-xs text-[hsl(var(--muted-foreground))] line-clamp-2">
                  {board.description || 'No description'}
                </p>
                <div className="mt-3 flex flex-wrap gap-1">
                  {board.columns.slice(0, 5).map((col) => (
                    <Badge key={col.id} className="text-[10px]">
                      {col.name}
                    </Badge>
                  ))}
                </div>
              </div>

              <div className="mt-4 flex items-center justify-between border-t pt-3 text-xs text-[hsl(var(--muted-foreground))]">
                <span>{board._count?.tasks ?? 0} active tasks</span>
                <div className="flex items-center gap-1">
                  {canWrite && (
                    <button
                      type="button"
                      onClick={() => void handleToggleArchive(board)}
                      aria-label={board.isArchived ? `Restore ${board.name}` : `Archive ${board.name}`}
                      className="rounded p-1 hover:bg-[hsl(var(--muted))]"
                    >
                      {board.isArchived ? (
                        <RotateCcw className="h-3.5 w-3.5" />
                      ) : (
                        <Archive className="h-3.5 w-3.5" />
                      )}
                    </button>
                  )}
                  {canDelete && (
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(board)}
                      aria-label={`Delete ${board.name}`}
                      className="rounded p-1 hover:text-red-600 hover:bg-[hsl(var(--muted))]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create Kanban Board"
        description="Creates Backlog, To Do, In Progress, In Review, and Done columns by default."
      >
        <form onSubmit={(e) => void handleCreate(e)} className="space-y-4">
          <Input
            label="Board name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Product Roadmap"
            required
            maxLength={120}
          />
          <label className="block space-y-1 text-xs">
            <span className="font-medium">Description (optional)</span>
            <textarea
              aria-label="Board description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={2}
              maxLength={500}
              className="w-full rounded-md border bg-[hsl(var(--background))] px-3 py-2 text-sm"
            />
          </label>
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setCreateOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={creating || !name.trim()}>
              {creating ? 'Creating...' : 'Create board'}
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete board"
        description={`Permanently delete "${deleteTarget?.name ?? ''}" and all columns and tasks inside it?`}
        confirmLabel="Delete board"
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => void handleDelete()}
      />
    </div>
  );
}
