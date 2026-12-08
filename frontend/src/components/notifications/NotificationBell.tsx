import { useCallback, useEffect, useState } from 'react';
import { Bell, CheckCheck } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/hooks/useToast';
import { ApiError, apiFetch } from '@/lib/api';
import type { WorkspaceSocketClient } from '@/lib/workspace-socket';
import type { NotificationItem } from '@/types/api';

interface NotificationBellProps {
  socketClient: WorkspaceSocketClient | null;
  activeWorkspaceId?: string;
}

export function NotificationBell({
  socketClient,
  activeWorkspaceId,
}: NotificationBellProps) {
  const navigate = useNavigate();
  const { pushToast } = useToast();

  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(false);

  const refreshInbox = useCallback(async () => {
    setLoading(true);
    try {
      const [listRes, countRes] = await Promise.all([
        apiFetch<{ items: NotificationItem[] }>('/notifications?limit=12'),
        apiFetch<{ unreadCount: number }>('/notifications/unread-count'),
      ]);
      setItems(listRes.items);
      setUnreadCount(countRes.unreadCount);
    } catch {
      // Ignore transient errors during background polling.
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([
      apiFetch<{ items: NotificationItem[] }>('/notifications?limit=12'),
      apiFetch<{ unreadCount: number }>('/notifications/unread-count'),
    ])
      .then(([listRes, countRes]) => {
        if (!active) return;
        setItems(listRes.items);
        setUnreadCount(countRes.unreadCount);
      })
      .catch(() => {
        // Ignore transient errors during initial bell load.
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!socketClient) return;

    const unsubNew = socketClient.onNotification((incoming) => {
      setItems((prev) => {
        if (prev.some((n) => n.id === incoming.id)) return prev;
        return [incoming, ...prev].slice(0, 20);
      });
      if (!incoming.readAt) {
        setUnreadCount((c) => c + 1);
      }
    });

    const unsubRead = socketClient.onNotificationRead(({ notificationId, readAt }) => {
      setItems((prev) =>
        prev.map((n) =>
          n.id === notificationId ? { ...n, readAt } : n,
        ),
      );
      setUnreadCount((c) => Math.max(0, c - 1));
    });

    const unsubReadAll = socketClient.onNotificationReadAll(() => {
      const nowIso = new Date().toISOString();
      setItems((prev) => prev.map((n) => ({ ...n, readAt: n.readAt ?? nowIso })));
      setUnreadCount(0);
    });

    const unsubReconnect = socketClient.onReconnect(() => {
      void refreshInbox();
    });

    return () => {
      unsubNew();
      unsubRead();
      unsubReadAll();
      unsubReconnect();
    };
  }, [socketClient, refreshInbox]);

  const handleMarkRead = async (notification: NotificationItem) => {
    if (!notification.readAt) {
      try {
        await apiFetch(`/notifications/${notification.id}/read`, { method: 'PATCH' });
        setItems((prev) =>
          prev.map((n) =>
            n.id === notification.id
              ? { ...n, readAt: new Date().toISOString() }
              : n,
          ),
        );
        setUnreadCount((c) => Math.max(0, c - 1));
      } catch (err) {
        pushToast(
          err instanceof ApiError ? err.message : 'Unable to mark notification read',
          'error',
        );
      }
    }
  };

  const handleNavigate = async (notification: NotificationItem) => {
    await handleMarkRead(notification);
    setOpen(false);

    if (notification.entityType === 'document') {
      navigate(`/workspaces/${notification.workspaceId}/documents/${notification.entityId}`);
      return;
    }

    if (notification.entityType === 'task') {
      const boardId =
        typeof notification.metadata?.boardId === 'string'
          ? notification.metadata.boardId
          : null;
      if (boardId) {
        navigate(
          `/workspaces/${notification.workspaceId}/boards/${boardId}?task=${notification.entityId}`,
        );
      } else {
        navigate(`/workspaces/${notification.workspaceId}/my-tasks`);
      }
      return;
    }

    navigate(`/workspaces/${notification.workspaceId}`);
  };

  const handleMarkAllRead = async () => {
    try {
      await apiFetch('/notifications/read-all', { method: 'PATCH' });
      const nowIso = new Date().toISOString();
      setItems((prev) => prev.map((n) => ({ ...n, readAt: n.readAt ?? nowIso })));
      setUnreadCount(0);
    } catch (err) {
      pushToast(
        err instanceof ApiError ? err.message : 'Unable to mark all read',
        'error',
      );
    }
  };

  const visibleItems =
    filter === 'unread' ? items.filter((n) => !n.readAt) : items;

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) void refreshInbox();
        }}
        aria-label="Notifications"
        aria-expanded={open}
        data-testid="notification-bell-button"
        className="relative inline-flex h-8 w-8 items-center justify-center rounded-md border hover:bg-[hsl(var(--muted))]"
      >
        <Bell className="h-4 w-4" />
        {unreadCount > 0 && (
          <span
            data-testid="notification-unread-badge"
            className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-bold text-white"
          >
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Notification center"
          className="absolute right-0 z-40 mt-2 w-80 sm:w-96 rounded-lg border bg-[hsl(var(--card))] shadow-xl"
        >
          <div className="flex items-center justify-between border-b px-3 py-2.5">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold">Notifications</span>
              <div className="flex rounded-md border p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setFilter('all')}
                  className={`rounded px-2 py-0.5 ${
                    filter === 'all' ? 'bg-[hsl(var(--muted))] font-medium' : ''
                  }`}
                >
                  All
                </button>
                <button
                  type="button"
                  onClick={() => setFilter('unread')}
                  className={`rounded px-2 py-0.5 ${
                    filter === 'unread' ? 'bg-[hsl(var(--muted))] font-medium' : ''
                  }`}
                >
                  Unread
                </button>
              </div>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={unreadCount === 0}
              onClick={() => void handleMarkAllRead()}
            >
              <CheckCheck className="h-3.5 w-3.5" />
              Mark all read
            </Button>
          </div>

          <div className="max-h-80 overflow-y-auto divide-y">
            {loading && items.length === 0 ? (
              <p className="p-4 text-xs text-[hsl(var(--muted-foreground))]">
                Loading notifications...
              </p>
            ) : visibleItems.length === 0 ? (
              <p className="p-4 text-xs text-[hsl(var(--muted-foreground))]">
                {filter === 'unread'
                  ? 'No unread notifications.'
                  : 'No notifications yet.'}
              </p>
            ) : (
              visibleItems.map((n) => (
                <div
                  key={n.id}
                  className={`flex items-start justify-between gap-2 px-3 py-2.5 text-left transition-colors ${
                    n.readAt ? 'opacity-75' : 'bg-[hsl(var(--primary))]/5'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => void handleNavigate(n)}
                    className="flex-1 text-left"
                  >
                    <p className="text-xs font-medium">{n.title}</p>
                    <p className="mt-0.5 text-[11px] text-[hsl(var(--muted-foreground))] line-clamp-2">
                      {n.message}
                    </p>
                    <p className="mt-1 text-[10px] text-[hsl(var(--muted-foreground))]">
                      {new Date(n.createdAt).toLocaleString()}
                    </p>
                  </button>
                  {!n.readAt && (
                    <button
                      type="button"
                      onClick={() => void handleMarkRead(n)}
                      aria-label={`Mark notification read: ${n.title}`}
                      className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full bg-[hsl(var(--primary))]"
                      title="Mark as read"
                    />
                  )}
                </div>
              ))
            )}
          </div>

          {activeWorkspaceId && (
            <div className="border-t px-3 py-2 text-center">
              <Link
                to={`/workspaces/${activeWorkspaceId}/notifications`}
                onClick={() => setOpen(false)}
                className="text-xs font-medium text-[hsl(var(--primary))] hover:underline"
              >
                Open full inbox
              </Link>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
