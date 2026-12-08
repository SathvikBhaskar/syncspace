import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { History, RotateCcw, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Input } from '@/components/ui/Input';
import { useToast } from '@/hooks/useToast';
import { ApiError, apiFetch } from '@/lib/api';
import type { DocumentVersionSummary } from '@/types/api';

interface VersionHistoryDrawerProps {
  open: boolean;
  onClose: () => void;
  documentId: string;
  canWrite: boolean;
  onRestored: (result: {
    generation: number;
    restoredFromVersionNumber: number;
  }) => Promise<void> | void;
}

export function VersionHistoryDrawer({
  open,
  onClose,
  documentId,
  canWrite,
  onRestored,
}: VersionHistoryDrawerProps) {
  const { pushToast } = useToast();
  const [versions, setVersions] = useState<DocumentVersionSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [label, setLabel] = useState('');
  const [creating, setCreating] = useState(false);
  const [previewVersion, setPreviewVersion] = useState<DocumentVersionSummary | null>(null);
  const [restoreTarget, setRestoreTarget] = useState<DocumentVersionSummary | null>(null);

  const fetchVersions = useCallback(async () => {
    setLoading(true);
    try {
      const list = await apiFetch<DocumentVersionSummary[]>(
        `/documents/${documentId}/versions`,
      );
      setVersions(list);
      if (list.length > 0) {
        setPreviewVersion((prev) =>
          prev ? list.find((v) => v.id === prev.id) ?? list[0] : list[0],
        );
      } else {
        setPreviewVersion(null);
      }
    } catch (err) {
      pushToast(
        err instanceof ApiError ? err.message : 'Unable to load version history',
        'error',
      );
    } finally {
      setLoading(false);
    }
  }, [documentId, pushToast]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    apiFetch<DocumentVersionSummary[]>(`/documents/${documentId}/versions`)
      .then((list) => {
        if (!active) return;
        setVersions(list);
        setPreviewVersion(list[0] ?? null);
      })
      .catch((err) => {
        if (active) {
          pushToast(
            err instanceof ApiError ? err.message : 'Unable to load version history',
            'error',
          );
        }
      });
    return () => {
      active = false;
    };
  }, [open, documentId, pushToast]);

  if (!open) return null;

  const handleCreate = async (event: FormEvent) => {
    event.preventDefault();
    if (!canWrite) return;
    setCreating(true);
    try {
      const created = await apiFetch<DocumentVersionSummary>(
        `/documents/${documentId}/versions`,
        {
          method: 'POST',
          body: { label: label.trim() || undefined },
        },
      );
      setLabel('');
      pushToast(`Saved version v${created.versionNumber}`, 'success');
      await fetchVersions();
    } catch (err) {
      pushToast(
        err instanceof ApiError ? err.message : 'Unable to save version',
        'error',
      );
    } finally {
      setCreating(false);
    }
  };

  const handleRestore = async () => {
    if (!restoreTarget) return;
    try {
      const res = await apiFetch<{
        documentId: string;
        generation: number;
        restoredFromVersionNumber: number;
      }>(`/documents/${documentId}/versions/${restoreTarget.id}/restore`, {
        method: 'POST',
      });
      pushToast(
        `Restored document to v${res.restoredFromVersionNumber} (gen ${res.generation})`,
        'success',
      );
      await onRestored(res);
      await fetchVersions();
    } catch (err) {
      pushToast(
        err instanceof ApiError ? err.message : 'Unable to restore version',
        'error',
      );
    }
  };

  return (
    <div className="fixed inset-y-0 right-0 z-40 flex w-full max-w-md flex-col border-l bg-[hsl(var(--card))] shadow-2xl">
      <div className="flex items-center justify-between border-b px-4 py-3">
        <div className="flex items-center gap-2">
          <History className="h-4 w-4 text-[hsl(var(--primary))]" />
          <h2 className="text-sm font-semibold">Version History</h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close version history"
          className="rounded p-1 text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--muted))]"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {canWrite && (
        <form onSubmit={(e) => void handleCreate(e)} className="border-b p-4 space-y-2.5">
          <Input
            label="Save named snapshot"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="e.g. Before API refactor"
            maxLength={120}
          />
          <Button type="submit" size="sm" loading={creating} className="w-full">
            Save snapshot
          </Button>
        </form>
      )}

      <div className="flex-1 overflow-y-auto divide-y">
        {loading && (
          <p className="p-4 text-xs text-[hsl(var(--muted-foreground))]">
            Loading versions...
          </p>
        )}
        {!loading && versions.length === 0 && (
          <p className="p-4 text-xs text-[hsl(var(--muted-foreground))]">
            No version snapshots saved yet.
          </p>
        )}
        {versions.map((ver) => (
          <div
            key={ver.id}
            className={`p-3.5 cursor-pointer transition-colors ${
              previewVersion?.id === ver.id
                ? 'bg-[hsl(var(--muted))]'
                : 'hover:bg-[hsl(var(--muted))]/50'
            }`}
            onClick={() => setPreviewVersion(ver)}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-xs font-semibold">
                  v{ver.versionNumber} {ver.label ? `— ${ver.label}` : ''}
                </p>
                <p className="mt-0.5 text-[11px] text-[hsl(var(--muted-foreground))]">
                  {new Date(ver.createdAt).toLocaleString()} •{' '}
                  {ver.createdBy?.name ?? 'Unknown'}
                </p>
              </div>
              {canWrite && (
                <Button
                  size="sm"
                  variant="secondary"
                  aria-label={`Restore v${ver.versionNumber}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setRestoreTarget(ver);
                  }}
                >
                  <RotateCcw className="h-3 w-3" />
                  Restore
                </Button>
              )}
            </div>
          </div>
        ))}
      </div>

      {previewVersion && (
        <div className="border-t bg-[hsl(var(--background))] p-4 max-h-56 overflow-y-auto">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[hsl(var(--muted-foreground))]">
            Preview (v{previewVersion.versionNumber})
          </p>
          <pre className="mt-2 whitespace-pre-wrap text-xs font-sans">
            {previewVersion.plainText || '(Empty document)'}
          </pre>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(restoreTarget)}
        onClose={() => setRestoreTarget(null)}
        onConfirm={handleRestore}
        variant="primary"
        title={`Restore version v${restoreTarget?.versionNumber ?? ''}?`}
        description="Current content will be auto-saved as a backup snapshot first. Active collaborators will synchronize to the restored generation."
        confirmLabel="Restore version"
      />
    </div>
  );
}
