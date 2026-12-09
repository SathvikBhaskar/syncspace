import { useEffect, useState, type FormEvent } from 'react';
import { Archive, CheckCircle2, Trash2, X } from 'lucide-react';
import { CommentThreadPanel } from '@/components/comments/CommentThreadPanel';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Input } from '@/components/ui/Input';
import { useToast } from '@/hooks/useToast';
import { ApiError, apiFetch } from '@/lib/api';
import type {
  TaskItem,
  TaskPriority,
  WorkspaceMember,
  WorkspaceRole,
} from '@/types/api';

interface TaskDetailDrawerProps {
  task: TaskItem | null;
  workspaceId: string;
  myRole: WorkspaceRole;
  members: WorkspaceMember[];
  onClose: () => void;
  onUpdated: (task: TaskItem) => void;
  onRemoved: (taskId: string) => void;
}

const PRIORITIES: TaskPriority[] = ['NONE', 'LOW', 'MEDIUM', 'HIGH', 'URGENT'];

export function TaskDetailDrawer({
  task,
  workspaceId,
  myRole,
  members,
  onClose,
  onUpdated,
  onRemoved,
}: TaskDetailDrawerProps) {
  if (!task) return null;
  return (
    <TaskDetailDrawerInner
      key={`${task.id}-${task.version}`}
      task={task}
      workspaceId={workspaceId}
      myRole={myRole}
      members={members}
      onClose={onClose}
      onUpdated={onUpdated}
      onRemoved={onRemoved}
    />
  );
}

function TaskDetailDrawerInner({
  task,
  workspaceId,
  myRole,
  members,
  onClose,
  onUpdated,
  onRemoved,
}: Omit<TaskDetailDrawerProps, 'task'> & { task: TaskItem }) {
  const { pushToast } = useToast();

  const [title, setTitle] = useState(task.title);
  const [description, setDescription] = useState(task.description ?? '');
  const [priority, setPriority] = useState<TaskPriority>(task.priority);
  const [assigneeId, setAssigneeId] = useState(task.assigneeId ?? '');
  const [dueDate, setDueDate] = useState(
    task.dueDate ? task.dueDate.slice(0, 10) : '',
  );
  const [labelsInput, setLabelsInput] = useState(task.labels.join(', '));
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const canWrite = myRole === 'OWNER' || myRole === 'ADMIN' || myRole === 'EDITOR';

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !confirmDelete) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [confirmDelete, onClose]);

  const handleSave = async (event: FormEvent) => {
    event.preventDefault();
    if (!canWrite || !title.trim()) return;
    setSaving(true);
    try {
      const labels = labelsInput
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 10);

      const updated = await apiFetch<TaskItem>(`/tasks/${task.id}`, {
        method: 'PATCH',
        body: {
          title: title.trim(),
          description: description.trim() || null,
          priority,
          assigneeId: assigneeId || null,
          dueDate: dueDate ? new Date(`${dueDate}T12:00:00.000Z`).toISOString() : null,
          labels,
          expectedVersion: task.version,
        },
      });
      onUpdated(updated);
      pushToast('Task updated', 'success');
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Unable to save task', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleCompleted = async () => {
    if (!canWrite) return;
    setSaving(true);
    try {
      const updated = await apiFetch<TaskItem>(`/tasks/${task.id}`, {
        method: 'PATCH',
        body: {
          completed: !task.completedAt,
          expectedVersion: task.version,
        },
      });
      onUpdated(updated);
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Unable to update status', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleArchive = async () => {
    if (!canWrite) return;
    try {
      await apiFetch(`/tasks/${task.id}/archive`, { method: 'POST' });
      onRemoved(task.id);
      onClose();
      pushToast('Task archived', 'info');
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Unable to archive task', 'error');
    }
  };

  const handleDelete = async () => {
    if (!canWrite) return;
    try {
      await apiFetch(`/tasks/${task.id}`, { method: 'DELETE' });
      onRemoved(task.id);
      onClose();
      pushToast('Task deleted', 'info');
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Unable to delete task', 'error');
    }
  };

  return (
    <div
      className="fixed inset-0 z-40 flex justify-end bg-black/40"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Task details"
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-lg flex-col border-l bg-[hsl(var(--background))] shadow-2xl"
      >
        <div className="flex items-center justify-between border-b px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Badge>{task.column?.name ?? 'Task'}</Badge>
            <span className="text-xs text-[hsl(var(--muted-foreground))]">
              v{task.version}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            {canWrite && (
              <>
                <Button
                  type="button"
                  size="sm"
                  variant={task.completedAt ? 'primary' : 'secondary'}
                  disabled={saving}
                  onClick={() => void handleToggleCompleted()}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {task.completedAt ? 'Completed' : 'Mark complete'}
                </Button>
                <button
                  type="button"
                  onClick={() => void handleArchive()}
                  aria-label="Archive task"
                  className="rounded p-1.5 text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--muted))]"
                >
                  <Archive className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  aria-label="Delete task"
                  className="rounded p-1.5 text-[hsl(var(--muted-foreground))] hover:text-red-600 hover:bg-[hsl(var(--muted))]"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close task details"
              className="rounded p-1.5 text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--muted))]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          <form onSubmit={(e) => void handleSave(e)} className="space-y-4">
            <Input
              label="Task title"
              value={title}
              disabled={!canWrite || saving}
              onChange={(e) => setTitle(e.target.value)}
              required
              maxLength={200}
            />

            <label className="block space-y-1 text-xs">
              <span className="font-medium">Description</span>
              <textarea
                aria-label="Task description"
                value={description}
                disabled={!canWrite || saving}
                onChange={(e) => setDescription(e.target.value)}
                rows={3}
                maxLength={4000}
                placeholder="Add implementation notes, acceptance criteria..."
                className="w-full rounded-md border bg-[hsl(var(--background))] px-3 py-2 text-sm"
              />
            </label>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block space-y-1 text-xs">
                <span className="font-medium">Priority</span>
                <select
                  aria-label="Task priority"
                  value={priority}
                  disabled={!canWrite || saving}
                  onChange={(e) => setPriority(e.target.value as TaskPriority)}
                  className="w-full rounded-md border bg-[hsl(var(--background))] px-2.5 py-2 text-sm"
                >
                  {PRIORITIES.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1 text-xs">
                <span className="font-medium">Assignee</span>
                <select
                  aria-label="Task assignee"
                  value={assigneeId}
                  disabled={!canWrite || saving}
                  onChange={(e) => setAssigneeId(e.target.value)}
                  className="w-full rounded-md border bg-[hsl(var(--background))] px-2.5 py-2 text-sm"
                >
                  <option value="">Unassigned</option>
                  {members.map((m) => (
                    <option key={m.userId} value={m.userId}>
                      {m.user.name} ({m.role})
                    </option>
                  ))}
                </select>
              </label>

              <Input
                label="Due date"
                type="date"
                value={dueDate}
                disabled={!canWrite || saving}
                onChange={(e) => setDueDate(e.target.value)}
              />

              <Input
                label="Labels (comma separated)"
                value={labelsInput}
                disabled={!canWrite || saving}
                onChange={(e) => setLabelsInput(e.target.value)}
                placeholder="backend, bug, sprint-1"
              />
            </div>

            {canWrite && (
              <div className="flex justify-end">
                <Button type="submit" size="sm" disabled={saving || !title.trim()}>
                  Save task details
                </Button>
              </div>
            )}
          </form>

          <div className="border-t pt-4">
            <CommentThreadPanel
              workspaceId={workspaceId}
              targetType="task"
              targetId={task.id}
              myRole={myRole}
              onCommentCountDelta={(delta) => {
                onUpdated({
                  ...task,
                  _count: {
                    comments: Math.max(0, (task._count?.comments ?? 0) + delta),
                  },
                });
              }}
            />
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={confirmDelete}
        title="Delete task"
        description={`Permanently delete "${task.title}" and its comments?`}
        confirmLabel="Delete task"
        onClose={() => setConfirmDelete(false)}
        onConfirm={() => {
          setConfirmDelete(false);
          void handleDelete();
        }}
      />
    </div>
  );
}
