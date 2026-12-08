import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import {
  CheckCircle2,
  Edit3,
  MessageSquare,
  Reply,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { Avatar } from '@/components/ui/Avatar';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/useToast';
import { ApiError, apiFetch } from '@/lib/api';
import type { CommentItem, WorkspaceMember, WorkspaceRole } from '@/types/api';

interface CommentThreadPanelProps {
  workspaceId: string;
  targetType: 'document' | 'task';
  targetId: string;
  myRole: WorkspaceRole;
  onCommentCountDelta?: (delta: number) => void;
}

const MENTION_MATCH_REGEX =
  /@\[([^\]]{1,80})\]\(([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)/gi;

function renderBodyWithMentions(
  body: string,
  memberNamesById: Map<string, string>,
): ReactNode[] {
  const parts: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  MENTION_MATCH_REGEX.lastIndex = 0;

  while ((match = MENTION_MATCH_REGEX.exec(body)) !== null) {
    if (match.index > lastIndex) {
      parts.push(body.slice(lastIndex, match.index));
    }
    const fallbackName = match[1];
    const userId = match[2].toLowerCase();
    const resolvedName = memberNamesById.get(userId) ?? fallbackName;

    parts.push(
      <span
        key={`${match.index}-${userId}`}
        className="mx-0.5 inline-flex items-center rounded bg-[hsl(var(--primary))]/15 px-1.5 py-0.5 text-xs font-medium text-[hsl(var(--primary))]"
      >
        @{resolvedName}
      </span>,
    );
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < body.length) {
    parts.push(body.slice(lastIndex));
  }
  return parts;
}

export function CommentThreadPanel({
  workspaceId,
  targetType,
  targetId,
  myRole,
  onCommentCountDelta,
}: CommentThreadPanelProps) {
  const { user } = useAuth();
  const { pushToast } = useToast();

  const [threads, setThreads] = useState<CommentItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [newBody, setNewBody] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [replyingToId, setReplyingToId] = useState<string | null>(null);
  const [replyBody, setReplyBody] = useState('');

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingBody, setEditingBody] = useState('');

  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionTargetField, setMentionTargetField] = useState<'new' | 'reply'>('new');

  const canWrite = myRole === 'OWNER' || myRole === 'ADMIN' || myRole === 'EDITOR';
  const isModerator = myRole === 'OWNER' || myRole === 'ADMIN';

  const basePath =
    targetType === 'document'
      ? `/documents/${targetId}/comments`
      : `/tasks/${targetId}/comments`;

  const loadComments = useCallback(
    async (cursor?: string) => {
      try {
        const qs = new URLSearchParams({ limit: '25' });
        if (cursor) qs.set('cursor', cursor);
        const res = await apiFetch<{ items: CommentItem[]; nextCursor: string | null }>(
          `${basePath}?${qs.toString()}`,
        );
        setThreads((prev) => (cursor ? [...prev, ...res.items] : res.items));
        setNextCursor(res.nextCursor);
        setError(null);
      } catch (err) {
        setError(err instanceof ApiError ? err.message : 'Unable to load comments');
      } finally {
        setLoading(false);
      }
    },
    [basePath],
  );

  useEffect(() => {
    let active = true;
    Promise.all([
      apiFetch<{ items: CommentItem[]; nextCursor: string | null }>(`${basePath}?limit=25`),
      apiFetch<WorkspaceMember[]>(`/workspaces/${workspaceId}/members`),
    ])
      .then(([commentsRes, memberList]) => {
        if (!active) return;
        setThreads(commentsRes.items);
        setNextCursor(commentsRes.nextCursor);
        setMembers(memberList);
        setError(null);
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof ApiError ? err.message : 'Unable to load comments');
        setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [basePath, workspaceId]);

  const memberNamesById = new Map(
    members.map((m) => [m.userId.toLowerCase(), m.user.name]),
  );

  const detectMention = (value: string, field: 'new' | 'reply') => {
    const match = /(?:^|\s)@([A-Za-z0-9_ .-]{0,30})$/.exec(value);
    if (match) {
      setMentionQuery(match[1].trim().toLowerCase());
      setMentionTargetField(field);
    } else if (mentionTargetField === field) {
      setMentionQuery(null);
    }
  };

  const insertMention = (member: WorkspaceMember) => {
    const token = `@[${member.user.name}](${member.userId}) `;
    const setter = mentionTargetField === 'new' ? setNewBody : setReplyBody;
    setter((prev) => prev.replace(/(?:^|\s)@([A-Za-z0-9_ .-]{0,30})$/, (full) => {
      const prefix = full.startsWith(' ') ? ' ' : '';
      return `${prefix}${token}`;
    }));
    setMentionQuery(null);
  };

  const filteredMembers =
    mentionQuery === null
      ? []
      : members
          .filter(
            (m) =>
              m.user.name.toLowerCase().includes(mentionQuery) ||
              m.user.email.toLowerCase().includes(mentionQuery),
          )
          .slice(0, 6);

  const handleCreateComment = async (event: FormEvent) => {
    event.preventDefault();
    if (!newBody.trim() || !canWrite) return;
    setSubmitting(true);
    try {
      const created = await apiFetch<CommentItem>(basePath, {
        method: 'POST',
        body: { body: newBody.trim() },
      });
      setThreads((prev) => [...prev, created]);
      setNewBody('');
      setMentionQuery(null);
      onCommentCountDelta?.(1);
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Unable to post comment', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateReply = async (parentId: string) => {
    if (!replyBody.trim() || !canWrite) return;
    setSubmitting(true);
    try {
      const created = await apiFetch<CommentItem>(basePath, {
        method: 'POST',
        body: { body: replyBody.trim(), parentId },
      });
      setThreads((prev) =>
        prev.map((thread) =>
          thread.id === parentId
            ? { ...thread, replies: [...(thread.replies ?? []), created] }
            : thread,
        ),
      );
      setReplyBody('');
      setReplyingToId(null);
      setMentionQuery(null);
      onCommentCountDelta?.(1);
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Unable to post reply', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveEdit = async (commentId: string, parentId: string | null) => {
    if (!editingBody.trim()) return;
    try {
      const updated = await apiFetch<CommentItem>(`/comments/${commentId}`, {
        method: 'PATCH',
        body: { body: editingBody.trim() },
      });
      setThreads((prev) =>
        prev.map((thread) => {
          if (parentId === null && thread.id === commentId) {
            return { ...thread, body: updated.body, editedAt: updated.editedAt };
          }
          if (parentId === thread.id) {
            return {
              ...thread,
              replies: (thread.replies ?? []).map((rep) =>
                rep.id === commentId ? updated : rep,
              ),
            };
          }
          return thread;
        }),
      );
      setEditingId(null);
      setEditingBody('');
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Unable to edit comment', 'error');
    }
  };

  const handleDelete = async (commentId: string, parentId: string | null) => {
    try {
      await apiFetch(`/comments/${commentId}`, { method: 'DELETE' });
      if (parentId === null) {
        const target = threads.find((t) => t.id === commentId);
        const removedCount = 1 + (target?.replies?.length ?? 0);
        setThreads((prev) => prev.filter((t) => t.id !== commentId));
        onCommentCountDelta?.(-removedCount);
      } else {
        setThreads((prev) =>
          prev.map((thread) =>
            thread.id === parentId
              ? {
                  ...thread,
                  replies: (thread.replies ?? []).filter((r) => r.id !== commentId),
                }
              : thread,
          ),
        );
        onCommentCountDelta?.(-1);
      }
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Unable to delete comment', 'error');
    }
  };

  const handleToggleResolve = async (comment: CommentItem) => {
    const endpoint = comment.resolvedAt
      ? `/comments/${comment.id}/reopen`
      : `/comments/${comment.id}/resolve`;
    try {
      const updated = await apiFetch<CommentItem>(endpoint, { method: 'POST' });
      setThreads((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
    } catch (err) {
      pushToast(
        err instanceof ApiError ? err.message : 'Unable to update thread status',
        'error',
      );
    }
  };

  const renderMentionSuggestions = (field: 'new' | 'reply') => {
    if (mentionQuery === null || mentionTargetField !== field || filteredMembers.length === 0) {
      return null;
    }
    return (
      <div
        role="listbox"
        aria-label="Mention workspace member"
        className="mt-1 rounded-md border bg-[hsl(var(--card))] p-1 shadow-md"
      >
        {filteredMembers.map((m) => (
          <button
            key={m.userId}
            type="button"
            onClick={() => insertMention(m)}
            className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-xs hover:bg-[hsl(var(--muted))]"
          >
            <span className="flex items-center gap-2 font-medium">
              <Avatar name={m.user.name} color={m.user.avatarColor} size="sm" />
              {m.user.name}
            </span>
            <span className="text-[10px] text-[hsl(var(--muted-foreground))]">
              {m.role}
            </span>
          </button>
        ))}
      </div>
    );
  };

  const renderSingleComment = (comment: CommentItem, parentId: string | null) => {
    const isAuthor = comment.authorId === user?.id;
    const canDelete = isAuthor || isModerator;
    const isEditing = editingId === comment.id;

    return (
      <div key={comment.id} className="space-y-1.5">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Avatar
              name={comment.author.name}
              color={comment.author.avatarColor}
              url={comment.author.avatarUrl}
              size="sm"
            />
            <div className="min-w-0">
              <p className="truncate text-xs font-medium">{comment.author.name}</p>
              <p className="text-[10px] text-[hsl(var(--muted-foreground))]">
                {new Date(comment.createdAt).toLocaleString()}
                {comment.editedAt ? ' (edited)' : ''}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {parentId === null && comment.resolvedAt && (
              <Badge className="border-emerald-500/40 text-emerald-700 dark:text-emerald-300 text-[10px]">
                Resolved
              </Badge>
            )}
            {parentId === null && canWrite && (
              <button
                type="button"
                onClick={() => void handleToggleResolve(comment)}
                title={comment.resolvedAt ? 'Reopen thread' : 'Resolve thread'}
                aria-label={comment.resolvedAt ? 'Reopen thread' : 'Resolve thread'}
                className="rounded p-1 text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--muted))]"
              >
                {comment.resolvedAt ? (
                  <RotateCcw className="h-3.5 w-3.5" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5" />
                )}
              </button>
            )}
            {isAuthor && canWrite && (
              <button
                type="button"
                onClick={() => {
                  setEditingId(comment.id);
                  setEditingBody(comment.body);
                }}
                aria-label="Edit comment"
                className="rounded p-1 text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--muted))]"
              >
                <Edit3 className="h-3.5 w-3.5" />
              </button>
            )}
            {canDelete && (
              <button
                type="button"
                onClick={() => void handleDelete(comment.id, parentId)}
                aria-label="Delete comment"
                className="rounded p-1 text-[hsl(var(--muted-foreground))] hover:text-red-600 hover:bg-[hsl(var(--muted))]"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {isEditing ? (
          <div className="space-y-1.5 pl-8">
            <textarea
              aria-label="Edit comment body"
              value={editingBody}
              onChange={(e) => setEditingBody(e.target.value)}
              rows={2}
              className="w-full rounded-md border bg-[hsl(var(--background))] px-2.5 py-1.5 text-xs"
            />
            <div className="flex gap-1.5">
              <Button
                type="button"
                size="sm"
                onClick={() => void handleSaveEdit(comment.id, parentId)}
              >
                Save
              </Button>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => {
                  setEditingId(null);
                  setEditingBody('');
                }}
              >
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <p className="pl-8 text-xs leading-relaxed whitespace-pre-wrap break-words">
            {renderBodyWithMentions(comment.body, memberNamesById)}
          </p>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[hsl(var(--muted-foreground))]">
        <MessageSquare className="h-3.5 w-3.5" />
        Discussion ({threads.length})
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300"
        >
          {error}
        </div>
      )}

      {loading ? (
        <p className="text-xs text-[hsl(var(--muted-foreground))]">Loading comments...</p>
      ) : threads.length === 0 ? (
        <p className="rounded-md border border-dashed p-3 text-xs text-[hsl(var(--muted-foreground))]">
          No comments yet. Mention teammates with <code>@</code> to notify them.
        </p>
      ) : (
        <div className="space-y-3">
          {threads.map((thread) => (
            <div
              key={thread.id}
              className="space-y-2 rounded-lg border bg-[hsl(var(--card))] p-3"
            >
              {renderSingleComment(thread, null)}

              {(thread.replies ?? []).length > 0 && (
                <div className="ml-6 space-y-2 border-l pl-3 pt-1">
                  {(thread.replies ?? []).map((rep) => renderSingleComment(rep, thread.id))}
                </div>
              )}

              {canWrite && (
                <div className="pl-8">
                  {replyingToId === thread.id ? (
                    <div className="space-y-1.5 pt-1">
                      <textarea
                        aria-label="Reply to comment"
                        value={replyBody}
                        onChange={(e) => {
                          setReplyBody(e.target.value);
                          detectMention(e.target.value, 'reply');
                        }}
                        placeholder="Write a reply... use @ to mention"
                        rows={2}
                        className="w-full rounded-md border bg-[hsl(var(--background))] px-2.5 py-1.5 text-xs"
                      />
                      {renderMentionSuggestions('reply')}
                      <div className="flex gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          disabled={submitting || !replyBody.trim()}
                          onClick={() => void handleCreateReply(thread.id)}
                        >
                          Reply
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            setReplyingToId(null);
                            setReplyBody('');
                            setMentionQuery(null);
                          }}
                        >
                          Cancel
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setReplyingToId(thread.id);
                        setReplyBody('');
                      }}
                      className="inline-flex items-center gap-1 text-[11px] text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]"
                    >
                      <Reply className="h-3 w-3" />
                      Reply
                    </button>
                  )}
                </div>
              )}
            </div>
          ))}

          {nextCursor && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void loadComments(nextCursor)}
            >
              Load older comments
            </Button>
          )}
        </div>
      )}

      {canWrite && (
        <form onSubmit={(e) => void handleCreateComment(e)} className="space-y-2">
          <textarea
            aria-label="Add comment"
            value={newBody}
            onChange={(e) => {
              setNewBody(e.target.value);
              detectMention(e.target.value, 'new');
            }}
            placeholder="Write a comment... type @ to mention a teammate"
            rows={2}
            maxLength={2000}
            className="w-full rounded-md border bg-[hsl(var(--background))] px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-[hsl(var(--primary))]"
          />
          {renderMentionSuggestions('new')}
          <div className="flex justify-end">
            <Button type="submit" size="sm" disabled={submitting || !newBody.trim()}>
              Post comment
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
