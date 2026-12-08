import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCorners,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  ArrowLeft,
  ArrowRight,
  Calendar,
  CheckCircle2,
  Lock,
  MessageSquare,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import {
  Link,
  useNavigate,
  useOutletContext,
  useParams,
  useSearchParams,
} from 'react-router-dom';
import type { WorkspaceOutletContext } from '@/components/AppShell';
import { TaskDetailDrawer } from '@/components/kanban/TaskDetailDrawer';
import { Avatar } from '@/components/ui/Avatar';
import { Badge, RoleBadge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { useToast } from '@/hooks/useToast';
import { ApiError, apiFetch } from '@/lib/api';
import type {
  BoardColumnMeta,
  BoardDetail,
  TaskItem,
  TaskPriority,
  WorkspaceMember,
  WorkspaceRole,
} from '@/types/api';

const PRIORITY_BADGE_STYLES: Record<TaskPriority, string> = {
  URGENT: 'border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-300',
  HIGH: 'border-orange-500/40 bg-orange-500/10 text-orange-700 dark:text-orange-300',
  MEDIUM: 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  LOW: 'border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300',
  NONE: '',
};

interface SortableTaskCardProps {
  task: TaskItem;
  columns: BoardColumnMeta[];
  canWrite: boolean;
  onOpen: (task: TaskItem) => void;
  onMoveToColumn: (task: TaskItem, targetColumnId: string) => void;
}

function SortableTaskCard({
  task,
  columns,
  canWrite,
  onOpen,
  onMoveToColumn,
}: SortableTaskCardProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({
      id: task.id,
      disabled: !canWrite,
      data: { type: 'task', task },
    });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  const [renderNowMs] = useState(() => Date.now());
  const isOverdue = Boolean(
    task.dueDate && !task.completedAt && new Date(task.dueDate).getTime() < renderNowMs,
  );

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...(canWrite ? attributes : {})}
      {...(canWrite ? listeners : {})}
      data-testid={`task-card-${task.id}`}
      className={`group rounded-lg border bg-[hsl(var(--background))] p-3 shadow-sm transition-shadow ${
        isDragging ? 'opacity-40 shadow-lg' : 'hover:border-[hsl(var(--primary))]/50'
      } ${canWrite ? 'cursor-grab active:cursor-grabbing' : ''}`}
    >
      <div className="flex items-start justify-between gap-2">
        <button
          type="button"
          onClick={() => onOpen(task)}
          className={`text-left text-sm font-medium hover:underline ${
            task.completedAt ? 'line-through text-[hsl(var(--muted-foreground))]' : ''
          }`}
        >
          {task.title}
        </button>
        {task.completedAt && (
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
        )}
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {task.priority !== 'NONE' && (
          <Badge className={`text-[10px] ${PRIORITY_BADGE_STYLES[task.priority]}`}>
            {task.priority}
          </Badge>
        )}
        {task.labels.slice(0, 3).map((label) => (
          <Badge key={label} className="text-[10px]">
            {label}
          </Badge>
        ))}
      </div>

      <div className="mt-3 flex items-center justify-between gap-2 text-[11px] text-[hsl(var(--muted-foreground))]">
        <div className="flex items-center gap-2">
          {task.dueDate && (
            <span
              className={`inline-flex items-center gap-1 ${
                isOverdue ? 'font-medium text-red-600 dark:text-red-400' : ''
              }`}
            >
              <Calendar className="h-3 w-3" />
              {new Date(task.dueDate).toLocaleDateString()}
            </span>
          )}
          {(task._count?.comments ?? 0) > 0 && (
            <span className="inline-flex items-center gap-1">
              <MessageSquare className="h-3 w-3" />
              {task._count?.comments}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {canWrite && (
            <select
              aria-label={`Move task ${task.title}`}
              value={task.columnId}
              onClick={(e) => e.stopPropagation()}
              onPointerDown={(e) => e.stopPropagation()}
              onChange={(e) => onMoveToColumn(task, e.target.value)}
              className="rounded border bg-[hsl(var(--card))] px-1 py-0.5 text-[10px]"
            >
              {columns.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          )}
          {task.assignee && (
            <span title={task.assignee.name}>
              <Avatar
                name={task.assignee.name}
                color={task.assignee.avatarColor}
                url={task.assignee.avatarUrl}
                size="sm"
              />
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

interface ColumnContainerProps {
  column: BoardColumnMeta;
  colIndex: number;
  totalColumns: number;
  allColumns: BoardColumnMeta[];
  tasks: TaskItem[];
  canWrite: boolean;
  onAddTask: (columnId: string, title: string) => Promise<void>;
  onOpenTask: (task: TaskItem) => void;
  onMoveTaskToColumn: (task: TaskItem, targetColumnId: string) => void;
  onMoveColumn: (columnId: string, direction: -1 | 1) => void;
  onRenameColumn: (columnId: string, nextName: string) => Promise<void>;
  onRequestDeleteColumn: (column: BoardColumnMeta) => void;
}

function ColumnContainer({
  column,
  colIndex,
  totalColumns,
  allColumns,
  tasks,
  canWrite,
  onAddTask,
  onOpenTask,
  onMoveTaskToColumn,
  onMoveColumn,
  onRenameColumn,
  onRequestDeleteColumn,
}: ColumnContainerProps) {
  const { setNodeRef, isOver } = useDroppable({
    id: `column:${column.id}`,
    data: { type: 'column', columnId: column.id },
  });

  const [adding, setAdding] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [creating, setCreating] = useState(false);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(column.name);

  const handleSubmitTask = async (e: FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim() || creating) return;
    setCreating(true);
    try {
      await onAddTask(column.id, newTitle.trim());
      setNewTitle('');
      setAdding(false);
    } finally {
      setCreating(false);
    }
  };

  const handleRenameSubmit = async () => {
    setEditingTitle(false);
    const trimmed = titleDraft.trim();
    if (!trimmed || trimmed === column.name) {
      setTitleDraft(column.name);
      return;
    }
    await onRenameColumn(column.id, trimmed);
  };

  return (
    <div
      ref={setNodeRef}
      data-testid={`kanban-column-${column.name}`}
      className={`flex w-72 shrink-0 flex-col rounded-xl border bg-[hsl(var(--card))] ${
        isOver ? 'ring-2 ring-[hsl(var(--primary))]' : ''
      }`}
    >
      <div className="flex items-center justify-between gap-2 border-b px-3 py-2.5">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          {editingTitle && canWrite ? (
            <input
              aria-label={`Rename column ${column.name}`}
              value={titleDraft}
              autoFocus
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={() => void handleRenameSubmit()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleRenameSubmit();
                if (e.key === 'Escape') {
                  setTitleDraft(column.name);
                  setEditingTitle(false);
                }
              }}
              className="w-full rounded border bg-[hsl(var(--background))] px-1.5 py-0.5 text-xs font-semibold"
            />
          ) : (
            <button
              type="button"
              disabled={!canWrite}
              onClick={() => {
                if (canWrite) {
                  setTitleDraft(column.name);
                  setEditingTitle(true);
                }
              }}
              className="truncate text-left text-xs font-semibold uppercase tracking-wider"
            >
              {column.name}
            </button>
          )}
          <Badge className="text-[10px]">{tasks.length}</Badge>
        </div>

        {canWrite && (
          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              disabled={colIndex === 0}
              onClick={() => onMoveColumn(column.id, -1)}
              aria-label={`Move column ${column.name} left`}
              className="rounded p-1 text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--muted))] disabled:opacity-30"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              disabled={colIndex === totalColumns - 1}
              onClick={() => onMoveColumn(column.id, 1)}
              aria-label={`Move column ${column.name} right`}
              className="rounded p-1 text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--muted))] disabled:opacity-30"
            >
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onRequestDeleteColumn(column)}
              aria-label={`Delete column ${column.name}`}
              className="rounded p-1 text-[hsl(var(--muted-foreground))] hover:text-red-600 hover:bg-[hsl(var(--muted))]"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      <div className="flex-1 space-y-2 p-2.5 min-h-[120px]">
        <SortableContext
          items={tasks.map((t) => t.id)}
          strategy={verticalListSortingStrategy}
        >
          {tasks.map((task) => (
            <SortableTaskCard
              key={task.id}
              task={task}
              columns={allColumns}
              canWrite={canWrite}
              onOpen={onOpenTask}
              onMoveToColumn={onMoveTaskToColumn}
            />
          ))}
        </SortableContext>

        {tasks.length === 0 && (
          <p className="py-6 text-center text-[11px] text-[hsl(var(--muted-foreground))]">
            No tasks
          </p>
        )}
      </div>

      {canWrite && (
        <div className="border-t p-2">
          {adding ? (
            <form onSubmit={(e) => void handleSubmitTask(e)} className="space-y-1.5">
              <input
                aria-label={`New task title in ${column.name}`}
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="Task title..."
                autoFocus
                maxLength={200}
                className="w-full rounded-md border bg-[hsl(var(--background))] px-2.5 py-1.5 text-xs"
              />
              <div className="flex gap-1.5">
                <Button type="submit" size="sm" disabled={creating || !newTitle.trim()}>
                  {creating ? 'Adding...' : 'Add task'}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setAdding(false);
                    setNewTitle('');
                  }}
                >
                  Cancel
                </Button>
              </div>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => setAdding(true)}
              aria-label={`Add task to ${column.name}`}
              className="flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-xs text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--muted))] hover:text-[hsl(var(--foreground))]"
            >
              <Plus className="h-3.5 w-3.5" />
              Add task
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function BoardDetailPage() {
  const { workspaceId, boardId } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const { socketClient, activeWorkspace } =
    useOutletContext<WorkspaceOutletContext>();
  const { pushToast } = useToast();

  const [board, setBoard] = useState<BoardDetail | null>(null);
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [loadedBoardId, setLoadedBoardId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loading = Boolean(boardId) && loadedBoardId !== boardId;

  const [filterQuery, setFilterQuery] = useState('');
  const [priorityFilter, setPriorityFilter] = useState<string>('ALL');
  const [assigneeFilter, setAssigneeFilter] = useState<string>('ALL');

  const [activeDragTask, setActiveDragTask] = useState<TaskItem | null>(null);
  const selectedTaskId = searchParams.get('task');

  const [addColumnOpen, setAddColumnOpen] = useState(false);
  const [newColumnName, setNewColumnName] = useState('');
  const [deleteColumnTarget, setDeleteColumnTarget] = useState<BoardColumnMeta | null>(
    null,
  );
  const [moveToColumnId, setMoveToColumnId] = useState<string>('');

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor),
  );

  const loadBoard = useCallback(async () => {
    if (!boardId || !workspaceId) return;
    try {
      const [detail, memberList] = await Promise.all([
        apiFetch<BoardDetail>(`/boards/${boardId}`),
        apiFetch<WorkspaceMember[]>(`/workspaces/${workspaceId}/members`),
      ]);
      setBoard(detail);
      setMembers(memberList);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load Kanban board');
    } finally {
      setLoadedBoardId(boardId);
    }
  }, [boardId, workspaceId]);

  useEffect(() => {
    if (!boardId || !workspaceId) return;
    let active = true;
    Promise.all([
      apiFetch<BoardDetail>(`/boards/${boardId}`),
      apiFetch<WorkspaceMember[]>(`/workspaces/${workspaceId}/members`),
    ])
      .then(([detail, memberList]) => {
        if (!active) return;
        setBoard(detail);
        setMembers(memberList);
        setError(null);
        setLoadedBoardId(boardId);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof ApiError ? err.message : 'Unable to load Kanban board');
        setLoadedBoardId(boardId);
      });
    return () => {
      active = false;
    };
  }, [boardId, workspaceId]);

  // Subscribe to real-time board changes via shared Socket.IO client.
  useEffect(() => {
    if (!socketClient || !boardId || !workspaceId) return;

    const leaveBoard = socketClient.joinBoard(boardId);
    const unsubEvents = socketClient.onBoardEvent((evt) => {
      if (evt.boardId !== boardId) return;

      if (evt.type === 'board.deleted') {
        pushToast('This board was deleted', 'info');
        navigate(`/workspaces/${workspaceId}/boards`, { replace: true });
        return;
      }

      if (evt.type === 'task.created' && evt.payload.task) {
        const incoming = evt.payload.task as TaskItem;
        setBoard((prev) => {
          if (!prev) return prev;
          if (prev.tasks.some((t) => t.id === incoming.id)) return prev;
          return { ...prev, tasks: [...prev.tasks, incoming] };
        });
        return;
      }

      if (
        (evt.type === 'task.updated' || evt.type === 'task.moved') &&
        evt.payload.task
      ) {
        const incoming = evt.payload.task as TaskItem;
        setBoard((prev) => {
          if (!prev) return prev;
          const exists = prev.tasks.some((t) => t.id === incoming.id);
          return {
            ...prev,
            tasks: exists
              ? prev.tasks.map((t) =>
                  t.id === incoming.id && incoming.version >= t.version ? incoming : t,
                )
              : [...prev.tasks, incoming],
          };
        });
        return;
      }

      if (evt.type === 'task.archived' || evt.type === 'task.deleted') {
        const removedId =
          typeof evt.payload.taskId === 'string'
            ? evt.payload.taskId
            : (evt.payload.task as { id?: string } | undefined)?.id;
        if (removedId) {
          setBoard((prev) =>
            prev
              ? { ...prev, tasks: prev.tasks.filter((t) => t.id !== removedId) }
              : prev,
          );
        }
        return;
      }

      if (
        evt.type === 'column.created' ||
        evt.type === 'column.updated' ||
        evt.type === 'column.reordered' ||
        evt.type === 'column.deleted' ||
        evt.type === 'board.updated' ||
        evt.type === 'board.archived' ||
        evt.type === 'board.restored'
      ) {
        void loadBoard();
      }
    });

    const unsubRole = socketClient.onBoardRoleUpdated((payload) => {
      if (payload.boardId !== boardId) return;
      setBoard((prev) => (prev ? { ...prev, myRole: payload.role } : prev));
    });

    const unsubRevoked = socketClient.onBoardRevoked((payload) => {
      if (payload.boardId !== boardId) return;
      pushToast(payload.reason, 'error');
      navigate(`/workspaces/${workspaceId}`, { replace: true });
    });

    const unsubReconnect = socketClient.onReconnect(() => {
      void loadBoard();
    });

    return () => {
      leaveBoard();
      unsubEvents();
      unsubRole();
      unsubRevoked();
      unsubReconnect();
    };
  }, [socketClient, boardId, workspaceId, loadBoard, navigate, pushToast]);

  const effectiveRole: WorkspaceRole =
    board?.myRole ?? activeWorkspace?.myRole ?? 'VIEWER';
  const canWrite =
    Boolean(board && !board.isArchived) &&
    (effectiveRole === 'OWNER' ||
      effectiveRole === 'ADMIN' ||
      effectiveRole === 'EDITOR');

  const filteredTasks = useMemo(() => {
    if (!board) return [];
    const q = filterQuery.trim().toLowerCase();
    return board.tasks
      .filter((t) => {
        if (q && !t.title.toLowerCase().includes(q) && !(t.description ?? '').toLowerCase().includes(q)) {
          return false;
        }
        if (priorityFilter !== 'ALL' && t.priority !== priorityFilter) {
          return false;
        }
        if (assigneeFilter === 'UNASSIGNED' && t.assigneeId !== null) {
          return false;
        }
        if (
          assigneeFilter !== 'ALL' &&
          assigneeFilter !== 'UNASSIGNED' &&
          t.assigneeId !== assigneeFilter
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
  }, [board, filterQuery, priorityFilter, assigneeFilter]);

  const selectedTask = useMemo(
    () => board?.tasks.find((t) => t.id === selectedTaskId) ?? null,
    [board, selectedTaskId],
  );

  const openTaskDrawer = (task: TaskItem) => {
    setSearchParams({ task: task.id }, { replace: true });
  };

  const closeTaskDrawer = () => {
    setSearchParams({}, { replace: true });
  };

  const handleAddTask = async (columnId: string, title: string) => {
    if (!board || !canWrite) return;
    try {
      const created = await apiFetch<TaskItem>(`/boards/${board.id}/tasks`, {
        method: 'POST',
        body: { columnId, title },
      });
      setBoard((prev) =>
        prev && !prev.tasks.some((t) => t.id === created.id)
          ? { ...prev, tasks: [...prev.tasks, created] }
          : prev,
      );
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Unable to create task', 'error');
      throw err;
    }
  };

  const performOptimisticMove = async (
    task: TaskItem,
    targetColumnId: string,
    targetIndex: number,
  ) => {
    if (!board || !canWrite) return;
    const snapshot = board;

    const destSiblings = board.tasks
      .filter((t) => t.columnId === targetColumnId && t.id !== task.id)
      .sort((a, b) => a.position - b.position);

    const prevItem = destSiblings[targetIndex - 1];
    const nextItem = destSiblings[targetIndex];
    const optimisticPos = prevItem && nextItem
      ? Math.floor((prevItem.position + nextItem.position) / 2)
      : nextItem
        ? nextItem.position - 1024
        : prevItem
          ? prevItem.position + 1024
          : 1024;

    setBoard({
      ...board,
      tasks: board.tasks.map((t) =>
        t.id === task.id
          ? { ...t, columnId: targetColumnId, position: optimisticPos }
          : t,
      ),
    });

    try {
      const moved = await apiFetch<TaskItem>(`/tasks/${task.id}/move`, {
        method: 'POST',
        body: {
          targetColumnId,
          targetIndex,
          expectedVersion: task.version,
        },
      });
      setBoard((prev) =>
        prev
          ? {
              ...prev,
              tasks: prev.tasks.map((t) => (t.id === moved.id ? moved : t)),
            }
          : prev,
      );
    } catch (err) {
      setBoard(snapshot);
      pushToast(
        err instanceof ApiError ? err.message : 'Move failed; restored board state',
        'error',
      );
      void loadBoard();
    }
  };

  const handleDragStart = (event: DragStartEvent) => {
    const task = event.active.data.current?.task as TaskItem | undefined;
    if (task) setActiveDragTask(task);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    setActiveDragTask(null);
    if (!board || !canWrite || !event.over) return;

    const dragged = board.tasks.find((t) => t.id === String(event.active.id));
    if (!dragged) return;

    const overId = String(event.over.id);
    let targetColumnId = dragged.columnId;
    let targetIndex = 0;

    if (overId.startsWith('column:')) {
      targetColumnId = overId.replace('column:', '');
      const colTasks = board.tasks.filter(
        (t) => t.columnId === targetColumnId && t.id !== dragged.id,
      );
      targetIndex = colTasks.length;
    } else {
      const overTask = board.tasks.find((t) => t.id === overId);
      if (!overTask) return;
      targetColumnId = overTask.columnId;
      const colTasks = board.tasks
        .filter((t) => t.columnId === targetColumnId && t.id !== dragged.id)
        .sort((a, b) => a.position - b.position);
      const idx = colTasks.findIndex((t) => t.id === overTask.id);
      targetIndex = idx >= 0 ? idx : colTasks.length;
    }

    if (targetColumnId === dragged.columnId && dragged.id === overId) {
      return;
    }

    void performOptimisticMove(dragged, targetColumnId, targetIndex);
  };

  const handleMoveColumn = async (columnId: string, direction: -1 | 1) => {
    if (!board || !canWrite) return;
    const ordered = [...board.columns].sort((a, b) => a.position - b.position);
    const idx = ordered.findIndex((c) => c.id === columnId);
    const targetIdx = idx + direction;
    if (idx < 0 || targetIdx < 0 || targetIdx >= ordered.length) return;

    const next = [...ordered];
    const [item] = next.splice(idx, 1);
    next.splice(targetIdx, 0, item!);

    try {
      const updated = await apiFetch<BoardColumnMeta[]>(
        `/boards/${board.id}/columns/reorder`,
        {
          method: 'POST',
          body: { columnIds: next.map((c) => c.id) },
        },
      );
      setBoard((prev) => (prev ? { ...prev, columns: updated } : prev));
    } catch (err) {
      pushToast(
        err instanceof ApiError ? err.message : 'Unable to reorder columns',
        'error',
      );
    }
  };

  const handleAddColumn = async (e: FormEvent) => {
    e.preventDefault();
    if (!board || !newColumnName.trim()) return;
    try {
      const created = await apiFetch<BoardColumnMeta>(
        `/boards/${board.id}/columns`,
        {
          method: 'POST',
          body: { name: newColumnName.trim() },
        },
      );
      setBoard((prev) =>
        prev ? { ...prev, columns: [...prev.columns, created] } : prev,
      );
      setNewColumnName('');
      setAddColumnOpen(false);
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Unable to add column', 'error');
    }
  };

  const handleRenameColumn = async (columnId: string, nextName: string) => {
    if (!board) return;
    try {
      const updated = await apiFetch<BoardColumnMeta>(
        `/boards/${board.id}/columns/${columnId}`,
        {
          method: 'PATCH',
          body: { name: nextName },
        },
      );
      setBoard((prev) =>
        prev
          ? {
              ...prev,
              columns: prev.columns.map((c) => (c.id === updated.id ? updated : c)),
            }
          : prev,
      );
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Unable to rename column', 'error');
    }
  };

  const handleConfirmDeleteColumn = async () => {
    if (!board || !deleteColumnTarget) return;
    try {
      const qs = moveToColumnId ? `?moveToColumnId=${encodeURIComponent(moveToColumnId)}` : '';
      await apiFetch(`/boards/${board.id}/columns/${deleteColumnTarget.id}${qs}`, {
        method: 'DELETE',
      });
      setDeleteColumnTarget(null);
      setMoveToColumnId('');
      await loadBoard();
      pushToast('Column deleted', 'info');
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Unable to delete column', 'error');
    }
  };

  if (loading) {
    return (
      <div className="p-6 text-sm text-[hsl(var(--muted-foreground))]">
        Loading Kanban board...
      </div>
    );
  }

  if (error || !board) {
    return (
      <div className="p-6">
        <div
          role="alert"
          className="rounded-lg border border-red-500/40 bg-red-500/10 p-4 text-sm text-red-700 dark:text-red-300"
        >
          {error ?? 'Board not found.'}
        </div>
      </div>
    );
  }

  const orderedColumns = [...board.columns].sort((a, b) => a.position - b.position);
  const deleteColTaskCount = deleteColumnTarget
    ? board.tasks.filter((t) => t.columnId === deleteColumnTarget.id).length
    : 0;
  const otherColumns = orderedColumns.filter((c) => c.id !== deleteColumnTarget?.id);

  return (
    <div className="flex h-full flex-col gap-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-xs text-[hsl(var(--muted-foreground))]">
            <Link to={`/workspaces/${board.workspaceId}/boards`} className="hover:underline">
              Boards
            </Link>
            <span>/</span>
            <span>{board.name}</span>
          </div>
          <div className="mt-1 flex items-center gap-2.5">
            <h1 className="text-xl font-bold tracking-tight">{board.name}</h1>
            <RoleBadge role={effectiveRole} />
            {board.isArchived && <Badge>Archived</Badge>}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[hsl(var(--muted-foreground))]" />
            <input
              aria-label="Filter board tasks"
              value={filterQuery}
              onChange={(e) => setFilterQuery(e.target.value)}
              placeholder="Filter tasks..."
              className="rounded-md border bg-[hsl(var(--background))] py-1.5 pl-8 pr-3 text-xs"
            />
          </div>

          <select
            aria-label="Filter by priority"
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value)}
            className="rounded-md border bg-[hsl(var(--background))] px-2 py-1.5 text-xs"
          >
            <option value="ALL">All priorities</option>
            <option value="URGENT">Urgent</option>
            <option value="HIGH">High</option>
            <option value="MEDIUM">Medium</option>
            <option value="LOW">Low</option>
            <option value="NONE">None</option>
          </select>

          <select
            aria-label="Filter by assignee"
            value={assigneeFilter}
            onChange={(e) => setAssigneeFilter(e.target.value)}
            className="rounded-md border bg-[hsl(var(--background))] px-2 py-1.5 text-xs"
          >
            <option value="ALL">All assignees</option>
            <option value="UNASSIGNED">Unassigned</option>
            {members.map((m) => (
              <option key={m.userId} value={m.userId}>
                {m.user.name}
              </option>
            ))}
          </select>

          {canWrite && (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => setAddColumnOpen(true)}
            >
              <Plus className="h-3.5 w-3.5" />
              Add column
            </Button>
          )}
        </div>
      </div>

      {!canWrite && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-md border bg-[hsl(var(--muted))] px-3.5 py-2 text-xs text-[hsl(var(--muted-foreground))]"
        >
          <Lock className="h-3.5 w-3.5 shrink-0" />
          <span>
            {board.isArchived
              ? 'This board is archived and read-only.'
              : `Read-only mode (${effectiveRole}). Only OWNER, ADMIN, or EDITOR members can modify boards or tasks.`}
          </span>
        </div>
      )}

      <div className="flex flex-1 gap-4 overflow-x-auto pb-4">
        <DndContext
          sensors={sensors}
          collisionDetection={closestCorners}
          onDragStart={handleDragStart}
          onDragEnd={handleDragEnd}
        >
          {orderedColumns.map((column, idx) => (
            <ColumnContainer
              key={column.id}
              column={column}
              colIndex={idx}
              totalColumns={orderedColumns.length}
              allColumns={orderedColumns}
              tasks={filteredTasks.filter((t) => t.columnId === column.id)}
              canWrite={canWrite}
              onAddTask={handleAddTask}
              onOpenTask={openTaskDrawer}
              onMoveTaskToColumn={(t, targetColId) => {
                if (targetColId === t.columnId) return;
                const destCount = board.tasks.filter(
                  (item) => item.columnId === targetColId,
                ).length;
                void performOptimisticMove(t, targetColId, destCount);
              }}
              onMoveColumn={(colId, dir) => void handleMoveColumn(colId, dir)}
              onRenameColumn={handleRenameColumn}
              onRequestDeleteColumn={(col) => {
                setDeleteColumnTarget(col);
                const firstOther = orderedColumns.find((c) => c.id !== col.id);
                setMoveToColumnId(firstOther?.id ?? '');
              }}
            />
          ))}

          <DragOverlay>
            {activeDragTask ? (
              <div className="w-72 rounded-lg border bg-[hsl(var(--card))] p-3 shadow-xl">
                <p className="text-sm font-medium">{activeDragTask.title}</p>
              </div>
            ) : null}
          </DragOverlay>
        </DndContext>
      </div>

      <TaskDetailDrawer
        task={selectedTask}
        workspaceId={board.workspaceId}
        myRole={effectiveRole}
        members={members}
        onClose={closeTaskDrawer}
        onUpdated={(updated) => {
          setBoard((prev) =>
            prev
              ? {
                  ...prev,
                  tasks: prev.tasks.map((t) => (t.id === updated.id ? updated : t)),
                }
              : prev,
          );
        }}
        onRemoved={(removedId) => {
          setBoard((prev) =>
            prev
              ? {
                  ...prev,
                  tasks: prev.tasks.filter((t) => t.id !== removedId),
                }
              : prev,
          );
        }}
      />

      <Modal
        open={addColumnOpen}
        onClose={() => setAddColumnOpen(false)}
        title="Add Board Column"
      >
        <form onSubmit={(e) => void handleAddColumn(e)} className="space-y-4">
          <Input
            label="Column name"
            value={newColumnName}
            onChange={(e) => setNewColumnName(e.target.value)}
            placeholder="QA Verification"
            required
            maxLength={60}
          />
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setAddColumnOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={!newColumnName.trim()}>
              Create column
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(deleteColumnTarget)}
        onClose={() => setDeleteColumnTarget(null)}
        title="Delete Column"
        description={
          deleteColTaskCount > 0
            ? `"${deleteColumnTarget?.name}" contains ${deleteColTaskCount} task(s). Choose a destination column so no tasks are lost.`
            : `Delete empty column "${deleteColumnTarget?.name ?? ''}"?`
        }
      >
        <div className="space-y-4">
          {deleteColTaskCount > 0 && (
            <label className="block space-y-1 text-xs">
              <span className="font-medium">Move existing tasks to</span>
              <select
                aria-label="Destination column"
                value={moveToColumnId}
                onChange={(e) => setMoveToColumnId(e.target.value)}
                className="w-full rounded-md border bg-[hsl(var(--background))] px-2.5 py-2 text-sm"
              >
                {otherColumns.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setDeleteColumnTarget(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="danger"
              disabled={deleteColTaskCount > 0 && !moveToColumnId}
              onClick={() => void handleConfirmDeleteColumn()}
            >
              Delete column
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
