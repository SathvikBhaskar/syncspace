import { useCallback, useEffect, useState } from 'react';
import { Bell, CheckCheck } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/hooks/useToast';
import { ApiError, apiFetch } from '@/lib/api';
import type { NotificationItem } from '@/types/api';

export function NotificationsPage() {
  const navigate = useNavigate();
  const { pushToast } = useToast();

  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadedFilter, setLoadedFilter] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loading = loadedFilter !== filter;

  const loadNotifications = useCallback(
    async (cursor?: string) => {
      try {
        const qs = new URLSearchParams({
          limit: '25',
          unreadOnly: String(filter === 'unread'),
        });
        if (cursor) qs.set('cursor', cursor);
        const res = await apiFetch<{ items: NotificationItem[]; nextCursor: string | null }>(
          `/notifications?${qs.toString()}`,
        );
        setItems((prev) => (cursor ? [...prev, ...res.items] : res.items));
        setNextCursor(res.nextCursor);
        setError(null);
      } catch (err) {
        setError(err instanceof ApiError ? err.message : 'Unable to load notifications');
      } finally {
        setLoadedFilter(filter);
      }
    },
    [filter],
  );

  useEffect(() => {
    let active = true;
    const qs = new URLSearchParams({
      limit: '25',
      unreadOnly: String(filter === 'unread'),
    });
    apiFetch<{ items: NotificationItem[]; nextCursor: string | null }>(
      `/notifications?${qs.toString()}`,
    )
      .then((res) => {
        if (!active) return;
        setItems(res.items);
        setNextCursor(res.nextCursor);
        setError(null);
        setLoadedFilter(filter);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof ApiError ? err.message : 'Unable to load notifications');
        setLoadedFilter(filter);
      });
    return () => {
      active = false;
    };
  }, [filter]);

  const handleMarkRead = async (n: NotificationItem) => {
    if (n.readAt) return;
    try {
      await apiFetch(`/notifications/${n.id}/read`, { method: 'PATCH' });
      const nowIso = new Date().toISOString();
      setItems((prev) =>
        filter === 'unread'
          ? prev.filter((item) => item.id !== n.id)
          : prev.map((item) => (item.id === n.id ? { ...item, readAt: nowIso } : item)),
      );
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Failed to mark read', 'error');
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await apiFetch('/notifications/read-all', { method: 'PATCH' });
      const nowIso = new Date().toISOString();
      setItems((prev) =>
        filter === 'unread'
          ? []
          : prev.map((item) => ({ ...item, readAt: item.readAt ?? nowIso })),
      );
      pushToast('All notifications marked read', 'success');
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Failed to mark all read', 'error');
    }
  };

  const handleOpenResource = async (n: NotificationItem) => {
    await handleMarkRead(n);
    if (n.entityType === 'document') {
      navigate(`/workspaces/${n.workspaceId}/documents/${n.entityId}`);
      return;
    }
    if (n.entityType === 'task') {
      const boardId =
        typeof n.metadata?.boardId === 'string' ? n.metadata.boardId : null;
      if (boardId) {
        navigate(`/workspaces/${n.workspaceId}/boards/${boardId}?task=${n.entityId}`);
      } else {
        navigate(`/workspaces/${n.workspaceId}/my-tasks`);
      }
      return;
    }
    navigate(`/workspaces/${n.workspaceId}`);
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Notification Inbox</h1>
          <p className="mt-1 text-sm text-[hsl(var(--muted-foreground))]">
            Mentions, task assignments, comment replies, and role updates across your workspaces.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex rounded-md border p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setFilter('all')}
              className={`rounded px-3 py-1 ${
                filter === 'all' ? 'bg-[hsl(var(--muted))] font-medium' : ''
              }`}
            >
              All
            </button>
            <button
              type="button"
              onClick={() => setFilter('unread')}
              className={`rounded px-3 py-1 ${
                filter === 'unread' ? 'bg-[hsl(var(--muted))] font-medium' : ''
              }`}
            >
              Unread
            </button>
          </div>

          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void handleMarkAllRead()}
          >
            <CheckCheck className="h-3.5 w-3.5" />
            Mark all read
          </Button>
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
        <p className="text-sm text-[hsl(var(--muted-foreground))]">Loading notifications...</p>
      ) : items.length === 0 ? (
        <div className="rounded-lg border border-dashed p-10 text-center">
          <Bell className="mx-auto h-8 w-8 text-[hsl(var(--muted-foreground))]" />
          <p className="mt-2 text-sm font-medium">
            {filter === 'unread' ? 'All caught up!' : 'No notifications yet'}
          </p>
        </div>
      ) : (
        <div className="divide-y rounded-lg border bg-[hsl(var(--card))]">
          {items.map((n) => (
            <div
              key={n.id}
              className={`flex items-start justify-between gap-4 p-4 ${
                n.readAt ? 'opacity-80' : 'bg-[hsl(var(--primary))]/5'
              }`}
            >
              <button
                type="button"
                onClick={() => void handleOpenResource(n)}
                className="flex-1 text-left"
              >
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium">{n.title}</span>
                  <Badge className="text-[10px]">{n.type}</Badge>
                  {n.workspace?.name && (
                    <span className="text-xs text-[hsl(var(--muted-foreground))]">
                      in {n.workspace.name}
                    </span>
                  )}
                </div>
                <p className="mt-1 text-xs text-[hsl(var(--muted-foreground))]">
                  {n.message}
                </p>
                <p className="mt-1 text-[11px] text-[hsl(var(--muted-foreground))]">
                  {new Date(n.createdAt).toLocaleString()}
                </p>
              </button>
              {!n.readAt && (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => void handleMarkRead(n)}
                >
                  Mark read
                </Button>
              )}
            </div>
          ))}
        </div>
      )}

      {nextCursor && (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => void loadNotifications(nextCursor)}
        >
          Load older notifications
        </Button>
      )}
    </div>
  );
}
