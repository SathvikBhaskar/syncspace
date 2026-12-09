import { useEffect, useRef, useState } from 'react';
import { FileText, Kanban, Search, SquareCheckBig, X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Badge } from '@/components/ui/Badge';
import { useFocusTrap } from '@/hooks/useFocusTrap';
import { ApiError, apiFetch } from '@/lib/api';
import type { SearchResultItem } from '@/types/api';

interface CommandSearchModalProps {
  open: boolean;
  onClose: () => void;
  workspaceId: string | undefined;
}

export function CommandSearchModal({
  open,
  onClose,
  workspaceId,
}: CommandSearchModalProps) {
  const navigate = useNavigate();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const requestSeqRef = useRef(0);

  useFocusTrap(open, dialogRef, inputRef);

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResultItem[]>([]);
  const [searchedWorkspaceId, setSearchedWorkspaceId] = useState<string | undefined>(
    workspaceId,
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 10);
    return () => window.clearTimeout(timer);
  }, [open, workspaceId]);

  useEffect(() => {
    if (!open || !workspaceId) return;
    const trimmed = query.trim();
    if (!trimmed) {
      requestSeqRef.current += 1;
      return;
    }

    const seq = requestSeqRef.current + 1;
    requestSeqRef.current = seq;
    const controller = new AbortController();

    const timer = window.setTimeout(() => {
      setLoading(true);
      setError(null);
      apiFetch<{ items: SearchResultItem[] }>(
        `/workspaces/${workspaceId}/search?q=${encodeURIComponent(trimmed)}&limit=20`,
        { signal: controller.signal },
      )
        .then((res) => {
          if (requestSeqRef.current !== seq) return;
          setSearchedWorkspaceId(workspaceId);
          setResults(res.items);
          setSelectedIndex(0);
          setLoading(false);
        })
        .catch((err) => {
          if (controller.signal.aborted || requestSeqRef.current !== seq) return;
          setError(err instanceof ApiError ? err.message : 'Search failed');
          setResults([]);
          setLoading(false);
        });
    }, 180);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [open, query, workspaceId]);

  const effectiveResults =
    query.trim() && searchedWorkspaceId === workspaceId ? results : [];

  const handleSelect = (item: SearchResultItem) => {
    onClose();
    if (item.type === 'document') {
      navigate(`/workspaces/${item.workspaceId}/documents/${item.id}`);
      return;
    }
    if (item.type === 'board') {
      navigate(`/workspaces/${item.workspaceId}/boards/${item.id}`);
      return;
    }
    if (item.type === 'task' && item.boardId) {
      navigate(`/workspaces/${item.workspaceId}/boards/${item.boardId}?task=${item.id}`);
    }
  };

  if (!open) return null;

  const docs = effectiveResults.filter((r) => r.type === 'document');
  const boards = effectiveResults.filter((r) => r.type === 'board');
  const tasks = effectiveResults.filter((r) => r.type === 'task');
  const ordered = [...docs, ...boards, ...tasks];

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 p-4 pt-20"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="Global workspace search"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            onClose();
          } else if (e.key === 'ArrowDown' && ordered.length > 0) {
            e.preventDefault();
            setSelectedIndex((i) => (i + 1) % ordered.length);
          } else if (e.key === 'ArrowUp' && ordered.length > 0) {
            e.preventDefault();
            setSelectedIndex((i) => (i - 1 + ordered.length) % ordered.length);
          } else if (e.key === 'Enter' && ordered[selectedIndex]) {
            e.preventDefault();
            handleSelect(ordered[selectedIndex]!);
          }
        }}
        className="w-full max-w-xl overflow-hidden rounded-xl border bg-[hsl(var(--card))] shadow-2xl"
      >
        <div className="flex items-center gap-2 border-b px-3.5 py-2.5">
          <Search className="h-4 w-4 text-[hsl(var(--muted-foreground))]" />
          <input
            ref={inputRef}
            aria-label="Search workspace documents, boards, and tasks"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              workspaceId
                ? 'Search documents, boards, tasks...'
                : 'Select a workspace to search...'
            }
            disabled={!workspaceId}
            className="flex-1 bg-transparent text-sm outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close search"
            className="rounded p-1 text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--muted))]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-96 overflow-y-auto p-2">
          {!query.trim() ? (
            <p className="p-4 text-center text-xs text-[hsl(var(--muted-foreground))]">
              Type to search titles, rich-text document bodies, board descriptions, and tasks.
            </p>
          ) : loading ? (
            <p className="p-4 text-center text-xs text-[hsl(var(--muted-foreground))]">
              Searching workspace...
            </p>
          ) : error ? (
            <p className="p-4 text-center text-xs text-red-600 dark:text-red-400">
              {error}
            </p>
          ) : ordered.length === 0 ? (
            <p className="p-4 text-center text-xs text-[hsl(var(--muted-foreground))]">
              No matching documents, boards, or tasks in this workspace.
            </p>
          ) : (
            <div className="space-y-3">
              {[
                { label: 'Documents', items: docs, icon: FileText },
                { label: 'Boards', items: boards, icon: Kanban },
                { label: 'Tasks', items: tasks, icon: SquareCheckBig },
              ]
                .filter((g) => g.items.length > 0)
                .map((group) => {
                  const Icon = group.icon;
                  return (
                    <div key={group.label}>
                      <p className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[hsl(var(--muted-foreground))]">
                        {group.label}
                      </p>
                      <div className="space-y-1">
                        {group.items.map((item) => {
                          const flatIndex = ordered.findIndex(
                            (x) => x.id === item.id && x.type === item.type,
                          );
                          const isSelected = flatIndex === selectedIndex;
                          return (
                            <button
                              key={`${item.type}-${item.id}`}
                              type="button"
                              onClick={() => handleSelect(item)}
                              className={`flex w-full items-start gap-2.5 rounded-md px-2.5 py-2 text-left transition-colors ${
                                isSelected
                                  ? 'bg-[hsl(var(--muted))]'
                                  : 'hover:bg-[hsl(var(--muted))]'
                              }`}
                            >
                              <Icon className="mt-0.5 h-4 w-4 shrink-0 text-[hsl(var(--primary))]" />
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2">
                                  <span className="truncate text-sm font-medium">
                                    {item.title}
                                  </span>
                                  {item.columnName && (
                                    <Badge className="text-[10px]">{item.columnName}</Badge>
                                  )}
                                  {item.priority && (
                                    <Badge className="text-[10px]">{item.priority}</Badge>
                                  )}
                                </div>
                                {item.snippet && (
                                  <p className="mt-0.5 truncate text-xs text-[hsl(var(--muted-foreground))]">
                                    {item.snippet}
                                  </p>
                                )}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
