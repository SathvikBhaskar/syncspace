import { useCallback, useEffect, useState } from 'react';
import { Activity } from 'lucide-react';
import { useParams } from 'react-router-dom';
import { Avatar } from '@/components/ui/Avatar';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { ApiError, apiFetch } from '@/lib/api';
import type { ActivityLogItem } from '@/types/api';

function formatActivityLabel(item: ActivityLogItem): string {
  const title =
    typeof item.metadata?.title === 'string'
      ? item.metadata.title
      : typeof item.metadata?.name === 'string'
        ? item.metadata.name
        : item.entityId.slice(0, 8);
  return `${item.action} · ${item.entityType} (${title})`;
}

export function WorkspaceActivityPage() {
  const { workspaceId } = useParams();
  const [items, setItems] = useState<ActivityLogItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loading = Boolean(workspaceId) && loadedKey !== workspaceId;

  const loadActivity = useCallback(
    async (cursor?: string) => {
      if (!workspaceId) return;
      try {
        const qs = new URLSearchParams({ limit: '25' });
        if (cursor) qs.set('cursor', cursor);
        const res = await apiFetch<{ items: ActivityLogItem[]; nextCursor: string | null }>(
          `/workspaces/${workspaceId}/activity?${qs.toString()}`,
        );
        setItems((prev) => (cursor ? [...prev, ...res.items] : res.items));
        setNextCursor(res.nextCursor);
        setError(null);
      } catch (err) {
        setError(err instanceof ApiError ? err.message : 'Unable to load activity feed');
      } finally {
        setLoadedKey(workspaceId);
      }
    },
    [workspaceId],
  );

  useEffect(() => {
    if (!workspaceId) return;
    let active = true;
    apiFetch<{ items: ActivityLogItem[]; nextCursor: string | null }>(
      `/workspaces/${workspaceId}/activity?limit=25`,
    )
      .then((res) => {
        if (!active) return;
        setItems(res.items);
        setNextCursor(res.nextCursor);
        setError(null);
        setLoadedKey(workspaceId);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof ApiError ? err.message : 'Unable to load activity feed');
        setLoadedKey(workspaceId);
      });
    return () => {
      active = false;
    };
  }, [workspaceId]);

  return (
    <div className="mx-auto max-w-4xl space-y-6 p-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Workspace Activity</h1>
        <p className="mt-1 text-sm text-[hsl(var(--muted-foreground))]">
          Timeline of workspace, document, board, and task events.
        </p>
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
        <p className="text-sm text-[hsl(var(--muted-foreground))]">Loading activity...</p>
      ) : items.length === 0 ? (
        <div className="rounded-lg border border-dashed p-10 text-center">
          <Activity className="mx-auto h-8 w-8 text-[hsl(var(--muted-foreground))]" />
          <p className="mt-2 text-sm font-medium">No activity recorded yet</p>
        </div>
      ) : (
        <div className="divide-y rounded-lg border bg-[hsl(var(--card))]">
          {items.map((item) => (
            <div key={item.id} className="flex items-center justify-between gap-4 px-4 py-3">
              <div className="flex items-center gap-3 min-w-0">
                <Avatar
                  name={item.actor?.name ?? 'System'}
                  color={item.actor?.avatarColor ?? '#64748b'}
                  url={item.actor?.avatarUrl}
                  size="sm"
                />
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">
                    {item.actor?.name ?? 'System'}{' '}
                    <span className="font-normal text-[hsl(var(--muted-foreground))]">
                      {formatActivityLabel(item)}
                    </span>
                  </p>
                  <p className="text-[11px] text-[hsl(var(--muted-foreground))]">
                    {new Date(item.createdAt).toLocaleString()}
                  </p>
                </div>
              </div>
              <Badge className="text-[10px] shrink-0">{item.action}</Badge>
            </div>
          ))}
        </div>
      )}

      {nextCursor && (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => void loadActivity(nextCursor)}
        >
          Load older activity
        </Button>
      )}
    </div>
  );
}
