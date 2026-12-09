import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Check,
  ChevronRight,
  CloudOff,
  History,
  Loader2,
  Lock,
  MessageSquare,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { CommentThreadPanel } from '@/components/comments/CommentThreadPanel';
import { CollaborativeEditor } from '@/components/editor/CollaborativeEditor';
import { VersionHistoryDrawer } from '@/components/editor/VersionHistoryDrawer';
import { Avatar } from '@/components/ui/Avatar';
import { Badge, RoleBadge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/useToast';
import { ApiError, apiFetch } from '@/lib/api';
import {
  YjsSocketProvider,
  type ProviderSnapshot,
} from '@/lib/yjs-socket-provider';
import type { DocumentMeta, WorkspaceRole } from '@/types/api';

function buildBreadcrumbChain(
  current: DocumentMeta,
  allDocs: DocumentMeta[],
): DocumentMeta[] {
  const byId = new Map(allDocs.map((d) => [d.id, d]));
  const chain: DocumentMeta[] = [current];
  let cursor = current.parentId;
  const seen = new Set<string>([current.id]);
  while (cursor && !seen.has(cursor)) {
    seen.add(cursor);
    const parent = byId.get(cursor);
    if (!parent) break;
    chain.unshift(parent);
    cursor = parent.parentId;
  }
  return chain;
}

export function DocumentEditorPage() {
  const { workspaceId, documentId } = useParams();
  const { user } = useAuth();
  const { pushToast } = useToast();
  const navigate = useNavigate();

  const [docMeta, setDocMeta] = useState<DocumentMeta | null>(null);
  const [breadcrumbs, setBreadcrumbs] = useState<DocumentMeta[]>([]);
  const [loadedDocId, setLoadedDocId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [titleDraft, setTitleDraft] = useState('');
  const [savingTitle, setSavingTitle] = useState(false);

  const [provider, setProvider] = useState<YjsSocketProvider | null>(null);
  const [snapshot, setSnapshot] = useState<ProviderSnapshot>({
    connectionStatus: 'connecting',
    saveStatus: 'saved',
    generation: 1,
    role: null,
    collaborators: [],
    errorMessage: null,
  });

  const [historyOpen, setHistoryOpen] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [restoreSeed, setRestoreSeed] = useState<{
    generation: number;
    stateUpdate: Uint8Array;
  } | null>(null);
  const providerRef = useRef<YjsSocketProvider | null>(null);
  const userRef = useRef(user);
  const pushToastRef = useRef(pushToast);
  const navigateRef = useRef(navigate);

  useEffect(() => {
    userRef.current = user;
    pushToastRef.current = pushToast;
    navigateRef.current = navigate;
  }, [user, pushToast, navigate]);

  const loading = Boolean(documentId) && loadedDocId !== documentId;

  useEffect(() => {
    if (!documentId || !workspaceId || !userRef.current) return;
    let active = true;

    Promise.all([
      apiFetch<DocumentMeta>(`/documents/${documentId}`),
      apiFetch<DocumentMeta[]>(`/workspaces/${workspaceId}/documents?includeArchived=true`),
    ])
      .then(([meta, allDocs]) => {
        if (!active) return;
        setDocMeta(meta);
        setTitleDraft(meta.title);
        setBreadcrumbs(buildBreadcrumbChain(meta, allDocs));
        setRestoreSeed(null);
        setLoadError(null);
        setLoadedDocId(documentId);
      })
      .catch((err) => {
        if (!active) return;
        setDocMeta(null);
        setLoadError(err instanceof ApiError ? err.message : 'Unable to load document.');
        setLoadedDocId(documentId);
      });

    return () => {
      active = false;
    };
  }, [documentId, workspaceId]);

  useEffect(() => {
    const activeUser = userRef.current;
    if (!docMeta || !activeUser || !workspaceId) return;

    const generation = restoreSeed?.generation ?? docMeta.generation;
    const nextProvider = new YjsSocketProvider(
      docMeta.id,
      activeUser,
      docMeta.myRole ?? null,
      generation,
      {
        onSnapshot: (next) => {
          setSnapshot(next);
        },
        onVersionRestored: ({ generation: nextGen, restoredFromVersionNumber, stateUpdate }) => {
          pushToastRef.current(
            `Document restored to v${restoredFromVersionNumber} (gen ${nextGen})`,
            'info',
          );
          setRestoreSeed({ generation: nextGen, stateUpdate });
        },
        onAccessRevoked: (reason) => {
          pushToastRef.current(reason, 'error');
          navigateRef.current(`/workspaces/${workspaceId}`, { replace: true });
        },
      },
      restoreSeed?.stateUpdate,
    );

    providerRef.current = nextProvider;
    // Defer setting state via microtask avoids synchronous setState warning inside useEffect.
    queueMicrotask(() => {
      if (providerRef.current === nextProvider) {
        setProvider(nextProvider);
      }
    });

    return () => {
      nextProvider.destroy();
      if (providerRef.current === nextProvider) {
        providerRef.current = null;
      }
    };
  }, [docMeta, workspaceId, restoreSeed]);

  const effectiveRole: WorkspaceRole | null = snapshot.role ?? docMeta?.myRole ?? null;
  const canEdit =
    Boolean(docMeta && !docMeta.isArchived) &&
    (effectiveRole === 'OWNER' ||
      effectiveRole === 'ADMIN' ||
      effectiveRole === 'EDITOR');

  const handleRenameSubmit = async (event?: FormEvent) => {
    event?.preventDefault();
    if (!docMeta || !canEdit) return;
    const trimmed = titleDraft.trim();
    if (!trimmed || trimmed === docMeta.title) {
      setTitleDraft(docMeta.title);
      return;
    }

    setSavingTitle(true);
    try {
      const updated = await apiFetch<DocumentMeta>(`/documents/${docMeta.id}`, {
        method: 'PATCH',
        body: { title: trimmed },
      });
      setDocMeta((prev) => (prev ? { ...prev, title: updated.title } : prev));
      setBreadcrumbs((prev) =>
        prev.map((item) => (item.id === updated.id ? { ...item, title: updated.title } : item)),
      );
      window.dispatchEvent(new CustomEvent('syncspace:documents-changed'));
      pushToast('Title updated', 'success');
    } catch (err) {
      setTitleDraft(docMeta.title);
      pushToast(err instanceof ApiError ? err.message : 'Unable to rename document', 'error');
    } finally {
      setSavingTitle(false);
    }
  };

  if (loading) {
    return (
      <div className="p-6 text-sm text-[hsl(var(--muted-foreground))]">
        Loading collaborative document...
      </div>
    );
  }

  if (loadError || !docMeta || !user) {
    return (
      <div className="p-6">
        <div
          role="alert"
          className="rounded-lg border border-red-500/40 bg-red-500/10 p-4 text-sm text-red-700 dark:text-red-300"
        >
          {loadError ?? 'Document could not be loaded.'}
        </div>
      </div>
    );
  }

  const renderConnectionBadge = () => {
    switch (snapshot.connectionStatus) {
      case 'connected':
        return (
          <Badge className="gap-1 border-emerald-500/40 text-emerald-700 dark:text-emerald-300">
            <Wifi className="h-3 w-3" />
            Connected
          </Badge>
        );
      case 'connecting':
      case 'reconnecting':
        return (
          <Badge className="gap-1 border-amber-500/40 text-amber-700 dark:text-amber-300">
            <Loader2 className="h-3 w-3 animate-spin" />
            {snapshot.connectionStatus === 'connecting' ? 'Connecting' : 'Reconnecting'}
          </Badge>
        );
      case 'offline':
        return (
          <Badge className="gap-1 border-amber-500/40 text-amber-700 dark:text-amber-300">
            <WifiOff className="h-3 w-3" />
            Offline
          </Badge>
        );
      case 'error':
        return (
          <Badge className="gap-1 border-red-500/40 text-red-700 dark:text-red-300">
            <AlertCircle className="h-3 w-3" />
            Sync Error
          </Badge>
        );
    }
  };

  const renderSaveBadge = () => {
    if (!canEdit) return null;
    switch (snapshot.saveStatus) {
      case 'saved':
        return (
          <Badge className="gap-1">
            <Check className="h-3 w-3 text-emerald-500" />
            Saved
          </Badge>
        );
      case 'saving':
        return (
          <Badge className="gap-1">
            <Loader2 className="h-3 w-3 animate-spin" />
            Saving...
          </Badge>
        );
      case 'unsaved':
        return (
          <Badge className="gap-1 border-amber-500/40 text-amber-700 dark:text-amber-300">
            <CloudOff className="h-3 w-3" />
            Pending sync
          </Badge>
        );
      case 'error':
        return (
          <Badge className="gap-1 border-red-500/40 text-red-700 dark:text-red-300">
            <AlertCircle className="h-3 w-3" />
            Save failed
          </Badge>
        );
    }
  };

  const uniqueCollaborators = Array.from(
    new Map(snapshot.collaborators.map((c) => [c.userId, c])).values(),
  );

  return (
    <div className="mx-auto max-w-5xl space-y-4 p-6">
      {/* Breadcrumbs & status strip */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="Document breadcrumbs" className="flex flex-wrap items-center gap-1 text-xs text-[hsl(var(--muted-foreground))]">
          <Link to={`/workspaces/${workspaceId}`} className="hover:text-[hsl(var(--foreground))]">
            Workspace
          </Link>
          {breadcrumbs.map((crumb, idx) => (
            <span key={crumb.id} className="flex items-center gap-1">
              <ChevronRight className="h-3.5 w-3.5" />
              {idx === breadcrumbs.length - 1 ? (
                <span className="font-medium text-[hsl(var(--foreground))]">
                  {crumb.title}
                </span>
              ) : (
                <Link
                  to={`/workspaces/${workspaceId}/documents/${crumb.id}`}
                  className="hover:text-[hsl(var(--foreground))]"
                >
                  {crumb.title}
                </Link>
              )}
            </span>
          ))}
        </nav>

        <div className="flex flex-wrap items-center gap-2">
          {/* Active collaborators */}
          {uniqueCollaborators.length > 0 && (
            <div
              className="flex items-center -space-x-1.5 mr-1"
              aria-label="Active collaborators"
              data-testid="collaborator-avatars"
            >
              {uniqueCollaborators.map((collab) => (
                <div
                  key={collab.userId}
                  title={`${collab.name} (${collab.role})`}
                  className="ring-2 ring-[hsl(var(--background))] rounded-full"
                >
                  <Avatar name={collab.name} color={collab.avatarColor} size="sm" />
                </div>
              ))}
            </div>
          )}

          <div aria-live="polite" className="flex items-center gap-2">
            {renderConnectionBadge()}
            {renderSaveBadge()}
          </div>
          {effectiveRole && <RoleBadge role={effectiveRole} />}

          <Button
            size="sm"
            variant="secondary"
            onClick={() => setCommentsOpen(true)}
          >
            <MessageSquare className="h-3.5 w-3.5" />
            Comments
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setHistoryOpen(true)}
          >
            <History className="h-3.5 w-3.5" />
            History
          </Button>
        </div>
      </div>

      {/* Read-only / archived / error notices */}
      {!canEdit && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-md border bg-[hsl(var(--muted))] px-3.5 py-2 text-xs text-[hsl(var(--muted-foreground))]"
        >
          <Lock className="h-3.5 w-3.5 shrink-0" />
          <span>
            {docMeta.isArchived
              ? 'This document is archived and read-only. Restore it from the sidebar to edit.'
              : `Read-only mode (${effectiveRole ?? 'VIEWER'}). Only OWNER, ADMIN, or EDITOR members can edit.`}
          </span>
        </div>
      )}

      {snapshot.errorMessage && (
        <div
          role="alert"
          className="rounded-md border border-red-500/40 bg-red-500/10 px-3.5 py-2 text-xs text-red-700 dark:text-red-300"
        >
          {snapshot.errorMessage}
        </div>
      )}

      {/* Editable document title */}
      <form onSubmit={(e) => void handleRenameSubmit(e)}>
        <input
          aria-label="Document title"
          value={titleDraft}
          disabled={!canEdit || savingTitle}
          onChange={(e) => setTitleDraft(e.target.value)}
          onBlur={() => void handleRenameSubmit()}
          maxLength={160}
          className="w-full bg-transparent text-2xl font-bold tracking-tight outline-none focus:underline disabled:cursor-default"
        />
      </form>

      {/* Collaborative Tiptap surface */}
      {provider && (
        <CollaborativeEditor
          key={`${docMeta.id}:${restoreSeed?.generation ?? docMeta.generation}`}
          provider={provider}
          userName={user.name}
          userColor={user.avatarColor}
          canEdit={canEdit}
        />
      )}

      <VersionHistoryDrawer
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        documentId={docMeta.id}
        canWrite={canEdit}
        onRestored={() => {
          // Server broadcasts document:restored to active room sockets cleanly.
        }}
      />

      {commentsOpen && effectiveRole && (
        <div
          className="fixed inset-0 z-40 flex justify-end bg-black/40"
          onClick={() => setCommentsOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Document comments"
            onClick={(e) => e.stopPropagation()}
            className="flex h-full w-full max-w-md flex-col border-l bg-[hsl(var(--background))] shadow-2xl"
          >
            <div className="flex items-center justify-between border-b px-4 py-3">
              <h2 className="text-sm font-semibold">Document Discussion</h2>
              <button
                type="button"
                onClick={() => setCommentsOpen(false)}
                aria-label="Close document comments"
                className="rounded p-1 text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--muted))]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4">
              <CommentThreadPanel
                workspaceId={docMeta.workspaceId}
                targetType="document"
                targetId={docMeta.id}
                myRole={effectiveRole}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
