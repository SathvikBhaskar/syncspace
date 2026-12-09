import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Archive,
  ChevronDown,
  ChevronRight,
  FilePlus,
  FileText,
  FolderInput,
  MoreHorizontal,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { NavLink, useNavigate, useParams } from 'react-router-dom';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { useToast } from '@/hooks/useToast';
import { ApiError, apiFetch } from '@/lib/api';
import { cn } from '@/lib/utils';
import type { DocumentMeta, DocumentTreeNode, WorkspaceRole } from '@/types/api';

interface DocumentTreeProps {
  workspaceId: string;
  myRole: WorkspaceRole;
  onNavigateItem?: () => void;
}

export function DocumentTree({
  workspaceId,
  myRole,
  onNavigateItem,
}: DocumentTreeProps) {
  const { documentId: activeDocumentId } = useParams();
  const { pushToast } = useToast();
  const navigate = useNavigate();

  const [tree, setTree] = useState<DocumentTreeNode[]>([]);
  const [flatDocs, setFlatDocs] = useState<DocumentMeta[]>([]);
  const [showArchived, setShowArchived] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [menuDocId, setMenuDocId] = useState<string | null>(null);

  const [createParentId, setCreateParentId] = useState<string | null | undefined>(undefined);
  const [newTitle, setNewTitle] = useState('');
  const [creating, setCreating] = useState(false);

  const [moveTarget, setMoveTarget] = useState<DocumentMeta | null>(null);
  const [moveParentId, setMoveParentId] = useState<string>('');
  const [moving, setMoving] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<DocumentMeta | null>(null);

  const canWrite = myRole === 'OWNER' || myRole === 'ADMIN' || myRole === 'EDITOR';
  const canDelete = myRole === 'OWNER' || myRole === 'ADMIN';

  const loadTree = useCallback(async () => {
    try {
      const [treeData, flatData] = await Promise.all([
        apiFetch<DocumentTreeNode[]>(
          `/workspaces/${workspaceId}/documents/tree?includeArchived=${String(showArchived)}`,
        ),
        apiFetch<DocumentMeta[]>(
          `/workspaces/${workspaceId}/documents?includeArchived=false`,
        ),
      ]);
      setTree(treeData);
      setFlatDocs(flatData);
    } catch {
      // Ignore sidebar load errors if workspace is switching.
    }
  }, [workspaceId, showArchived]);

  useEffect(() => {
    let active = true;
    Promise.all([
      apiFetch<DocumentTreeNode[]>(
        `/workspaces/${workspaceId}/documents/tree?includeArchived=${String(showArchived)}`,
      ),
      apiFetch<DocumentMeta[]>(
        `/workspaces/${workspaceId}/documents?includeArchived=false`,
      ),
    ])
      .then(([treeData, flatData]) => {
        if (!active) return;
        setTree(treeData);
        setFlatDocs(flatData);
      })
      .catch(() => {
        // Ignore transient errors on unmount.
      });
    return () => {
      active = false;
    };
  }, [workspaceId, showArchived]);

  useEffect(() => {
    const handler = () => {
      void loadTree();
    };
    window.addEventListener('syncspace:documents-changed', handler);
    return () => window.removeEventListener('syncspace:documents-changed', handler);
  }, [loadTree]);

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleCreate = async (event: FormEvent) => {
    event.preventDefault();
    if (!newTitle.trim() || createParentId === undefined) return;
    setCreating(true);
    try {
      const created = await apiFetch<DocumentMeta>(
        `/workspaces/${workspaceId}/documents`,
        {
          method: 'POST',
          body: {
            title: newTitle.trim(),
            parentId: createParentId ?? undefined,
          },
        },
      );
      if (createParentId) {
        setExpandedIds((prev) => new Set(prev).add(createParentId));
      }
      setNewTitle('');
      setCreateParentId(undefined);
      pushToast(`Created "${created.title}"`, 'success');
      await loadTree();
      onNavigateItem?.();
      navigate(`/workspaces/${workspaceId}/documents/${created.id}`);
    } catch (err) {
      pushToast(
        err instanceof ApiError ? err.message : 'Unable to create document',
        'error',
      );
    } finally {
      setCreating(false);
    }
  };

  const handleMove = async (event: FormEvent) => {
    event.preventDefault();
    if (!moveTarget) return;
    setMoving(true);
    try {
      await apiFetch(`/documents/${moveTarget.id}/move`, {
        method: 'POST',
        body: { parentId: moveParentId === '' ? null : moveParentId },
      });
      pushToast(`Moved "${moveTarget.title}"`, 'success');
      setMoveTarget(null);
      await loadTree();
    } catch (err) {
      pushToast(
        err instanceof ApiError ? err.message : 'Unable to move document',
        'error',
      );
    } finally {
      setMoving(false);
    }
  };

  const handleArchiveToggle = async (doc: DocumentMeta) => {
    setMenuDocId(null);
    try {
      await apiFetch(
        `/documents/${doc.id}/${doc.isArchived ? 'restore' : 'archive'}`,
        { method: 'POST' },
      );
      pushToast(doc.isArchived ? 'Document restored' : 'Document archived', 'success');
      await loadTree();
    } catch (err) {
      pushToast(
        err instanceof ApiError ? err.message : 'Unable to update document archive state',
        'error',
      );
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await apiFetch(`/documents/${deleteTarget.id}`, { method: 'DELETE' });
      pushToast(`Deleted "${deleteTarget.title}"`, 'success');
      const wasActive = activeDocumentId === deleteTarget.id;
      await loadTree();
      if (wasActive) {
        navigate(`/workspaces/${workspaceId}`, { replace: true });
      }
    } catch (err) {
      pushToast(
        err instanceof ApiError ? err.message : 'Unable to delete document',
        'error',
      );
    }
  };

  const renderNode = (node: DocumentTreeNode, depth = 0) => {
    const hasChildren = node.children.length > 0;
    const isExpanded = expandedIds.has(node.id);
    const isMenuOpen = menuDocId === node.id;

    return (
      <div key={node.id}>
        <div
          className="group relative flex items-center gap-1 rounded-md pr-1 hover:bg-[hsl(var(--muted))]"
          style={{ paddingLeft: `${depth * 12 + 4}px` }}
        >
          <button
            type="button"
            aria-label={isExpanded ? 'Collapse folder' : 'Expand folder'}
            onClick={() => toggleExpand(node.id)}
            className={cn(
              'flex h-5 w-5 shrink-0 items-center justify-center rounded text-[hsl(var(--muted-foreground))]',
              !hasChildren && 'invisible',
            )}
          >
            {isExpanded ? (
              <ChevronDown className="h-3.5 w-3.5" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" />
            )}
          </button>

          <NavLink
            to={`/workspaces/${workspaceId}/documents/${node.id}`}
            onClick={onNavigateItem}
            className={({ isActive }) =>
              cn(
                'flex flex-1 min-w-0 items-center gap-1.5 py-1.5 text-xs font-medium',
                isActive
                  ? 'text-[hsl(var(--primary))]'
                  : 'text-[hsl(var(--foreground))]',
                node.isArchived && 'opacity-50 line-through',
              )
            }
          >
            <FileText className="h-3.5 w-3.5 shrink-0 opacity-75" />
            <span className="truncate">{node.title}</span>
          </NavLink>

          {canWrite && (
            <button
              type="button"
              aria-label={`Document actions for ${node.title}`}
              onClick={() => setMenuDocId((prev) => (prev === node.id ? null : node.id))}
              className="rounded p-1 opacity-0 group-hover:opacity-100 focus:opacity-100 text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]"
            >
              <MoreHorizontal className="h-3.5 w-3.5" />
            </button>
          )}

          {isMenuOpen && (
            <div className="absolute right-0 top-7 z-30 w-44 rounded-md border bg-[hsl(var(--card))] p-1 shadow-lg">
              {!node.isArchived && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setMenuDocId(null);
                      setCreateParentId(node.id);
                    }}
                    className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-xs hover:bg-[hsl(var(--muted))]"
                  >
                    <FilePlus className="h-3.5 w-3.5" />
                    New sub-document
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMenuDocId(null);
                      setMoveTarget(node);
                      setMoveParentId(node.parentId ?? '');
                    }}
                    className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-xs hover:bg-[hsl(var(--muted))]"
                  >
                    <FolderInput className="h-3.5 w-3.5" />
                    Move document
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => void handleArchiveToggle(node)}
                className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-xs hover:bg-[hsl(var(--muted))]"
              >
                {node.isArchived ? (
                  <>
                    <RotateCcw className="h-3.5 w-3.5" />
                    Restore
                  </>
                ) : (
                  <>
                    <Archive className="h-3.5 w-3.5" />
                    Archive
                  </>
                )}
              </button>
              {canDelete && (
                <button
                  type="button"
                  onClick={() => {
                    setMenuDocId(null);
                    setDeleteTarget(node);
                  }}
                  className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-xs text-red-600 dark:text-red-400 hover:bg-[hsl(var(--muted))]"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete
                </button>
              )}
            </div>
          )}
        </div>

        {hasChildren && isExpanded && (
          <div>{node.children.map((child) => renderNode(child, depth + 1))}</div>
        )}
      </div>
    );
  };

  return (
    <div className="pt-3">
      <div className="flex items-center justify-between px-2.5 pb-1">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-[hsl(var(--muted-foreground))]">
          Documents
        </span>
        {canWrite && (
          <button
            type="button"
            aria-label="New document"
            title="New document"
            onClick={() => setCreateParentId(null)}
            className="rounded p-1 text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--muted))] hover:text-[hsl(var(--foreground))]"
          >
            <FilePlus className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {tree.length === 0 ? (
        <p className="px-2.5 py-2 text-xs text-[hsl(var(--muted-foreground))]">
          No documents yet
        </p>
      ) : (
        <div className="space-y-0.5">{tree.map((node) => renderNode(node, 0))}</div>
      )}

      <button
        type="button"
        onClick={() => setShowArchived((prev) => !prev)}
        className="mt-2 px-2.5 text-[11px] text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]"
      >
        {showArchived ? 'Hide archived' : 'Show archived'}
      </button>

      <Modal
        open={createParentId !== undefined}
        onClose={() => {
          setCreateParentId(undefined);
          setNewTitle('');
        }}
        title={createParentId ? 'New nested document' : 'New document'}
        description="Create a collaborative document in this workspace."
      >
        <form onSubmit={(e) => void handleCreate(e)} className="space-y-4">
          <Input
            label="Document title"
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder="Engineering Spec"
            maxLength={160}
            data-autofocus
            required
          />
          <div className="flex justify-end gap-2">
            <Button
              variant="secondary"
              onClick={() => setCreateParentId(undefined)}
              disabled={creating}
            >
              Cancel
            </Button>
            <Button type="submit" loading={creating}>
              Create document
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(moveTarget)}
        onClose={() => setMoveTarget(null)}
        title={`Move "${moveTarget?.title ?? ''}"`}
        description="Choose a new parent document or place at workspace root."
      >
        <form onSubmit={(e) => void handleMove(e)} className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="move-parent" className="block text-sm font-medium">
              Destination parent
            </label>
            <select
              id="move-parent"
              value={moveParentId}
              onChange={(e) => setMoveParentId(e.target.value)}
              className="h-9 w-full rounded-md border bg-[hsl(var(--background))] px-2.5 text-sm"
            >
              <option value="">Workspace root (no parent)</option>
              {flatDocs
                .filter((d) => d.id !== moveTarget?.id)
                .map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.title}
                  </option>
                ))}
            </select>
          </div>
          <div className="flex justify-end gap-2">
            <Button
              variant="secondary"
              onClick={() => setMoveTarget(null)}
              disabled={moving}
            >
              Cancel
            </Button>
            <Button type="submit" loading={moving}>
              Move
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
        title="Delete document permanently?"
        description={`"${deleteTarget?.title ?? ''}" and all its version snapshots will be deleted permanently.`}
        confirmLabel="Delete document"
      />
    </div>
  );
}
