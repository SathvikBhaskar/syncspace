import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Copy, Crown, Trash2, UserPlus } from 'lucide-react';
import { useNavigate, useOutletContext, useParams } from 'react-router-dom';
import type { WorkspaceOutletContext } from '@/components/AppShell';
import { Avatar } from '@/components/ui/Avatar';
import { RoleBadge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Input } from '@/components/ui/Input';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/useToast';
import { ApiError, apiFetch } from '@/lib/api';
import type { WorkspaceInvitation, WorkspaceMember, WorkspaceRole } from '@/types/api';

export function WorkspaceMembersPage() {
  const { workspaceId } = useParams();
  const { user } = useAuth();
  const { activeWorkspace, reloadWorkspaces } = useOutletContext<WorkspaceOutletContext>();
  const { pushToast } = useToast();
  const navigate = useNavigate();

  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [invitations, setInvitations] = useState<WorkspaceInvitation[]>([]);
  const [loadedId, setLoadedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const loading = Boolean(workspaceId) && loadedId !== workspaceId;

  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'ADMIN' | 'EDITOR' | 'VIEWER'>('EDITOR');
  const [inviting, setInviting] = useState(false);
  const [latestInviteUrl, setLatestInviteUrl] = useState<string | null>(null);

  const [removeTarget, setRemoveTarget] = useState<WorkspaceMember | null>(null);
  const [transferTarget, setTransferTarget] = useState<WorkspaceMember | null>(null);

  const myMembership = members.find((m) => m.userId === user?.id);
  const myRole: WorkspaceRole | undefined = myMembership?.role ?? activeWorkspace?.myRole;
  const canManageInvites = myRole === 'OWNER' || myRole === 'ADMIN';

  const loadData = useCallback(async () => {
    if (!workspaceId) return;
    try {
      const memberList = await apiFetch<WorkspaceMember[]>(`/workspaces/${workspaceId}/members`);
      setMembers(memberList);

      const currentRole = memberList.find((m) => m.userId === user?.id)?.role;
      if (currentRole === 'OWNER' || currentRole === 'ADMIN') {
        const inviteList = await apiFetch<WorkspaceInvitation[]>(
          `/workspaces/${workspaceId}/invitations`,
        );
        setInvitations(inviteList);
      } else {
        setInvitations([]);
      }
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load workspace members.');
    } finally {
      setLoadedId(workspaceId);
    }
  }, [workspaceId, user?.id]);

  useEffect(() => {
    if (!workspaceId) return;
    let active = true;

    apiFetch<WorkspaceMember[]>(`/workspaces/${workspaceId}/members`)
      .then(async (memberList) => {
        if (!active) return;
        setMembers(memberList);
        const currentRole = memberList.find((m) => m.userId === user?.id)?.role;
        if (currentRole === 'OWNER' || currentRole === 'ADMIN') {
          const inviteList = await apiFetch<WorkspaceInvitation[]>(
            `/workspaces/${workspaceId}/invitations`,
          );
          if (active) setInvitations(inviteList);
        } else {
          setInvitations([]);
        }
        if (active) {
          setError(null);
          setLoadedId(workspaceId);
        }
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof ApiError ? err.message : 'Unable to load workspace members.');
          setLoadedId(workspaceId);
        }
      });

    return () => {
      active = false;
    };
  }, [workspaceId, user?.id]);

  const handleCreateInvite = async (event: FormEvent) => {
    event.preventDefault();
    if (!workspaceId || !inviteEmail.trim()) return;

    setInviting(true);
    setLatestInviteUrl(null);
    try {
      const created = await apiFetch<WorkspaceInvitation>(
        `/workspaces/${workspaceId}/invitations`,
        {
          method: 'POST',
          body: {
            email: inviteEmail.trim(),
            role: inviteRole,
          },
        },
      );
      setInviteEmail('');
      setLatestInviteUrl(created.inviteUrl ?? null);
      pushToast(`Invitation created for ${created.email}`, 'success');
      await loadData();
    } catch (err) {
      pushToast(
        err instanceof ApiError ? err.message : 'Failed to create invitation',
        'error',
      );
    } finally {
      setInviting(false);
    }
  };

  const handleRevokeInvite = async (invitationId: string) => {
    if (!workspaceId) return;
    try {
      await apiFetch(`/workspaces/${workspaceId}/invitations/${invitationId}`, {
        method: 'DELETE',
      });
      pushToast('Invitation revoked', 'success');
      setInvitations((prev) => prev.filter((item) => item.id !== invitationId));
    } catch (err) {
      pushToast(
        err instanceof ApiError ? err.message : 'Failed to revoke invitation',
        'error',
      );
    }
  };

  const handleRoleChange = async (memberId: string, role: WorkspaceRole) => {
    if (!workspaceId) return;
    try {
      const updated = await apiFetch<WorkspaceMember>(
        `/workspaces/${workspaceId}/members/${memberId}`,
        {
          method: 'PATCH',
          body: { role },
        },
      );
      setMembers((prev) => prev.map((m) => (m.id === memberId ? updated : m)));
      pushToast(`Updated role to ${role}`, 'success');
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Unable to update role', 'error');
    }
  };

  const handleRemoveMember = async () => {
    if (!workspaceId || !removeTarget) return;
    try {
      await apiFetch(`/workspaces/${workspaceId}/members/${removeTarget.id}`, {
        method: 'DELETE',
      });
      const isSelf = removeTarget.userId === user?.id;
      pushToast(isSelf ? 'You left the workspace' : 'Member removed', 'success');
      await reloadWorkspaces();
      if (isSelf) {
        navigate('/workspaces', { replace: true });
      } else {
        await loadData();
      }
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Unable to remove member', 'error');
    }
  };

  const handleTransferOwnership = async () => {
    if (!workspaceId || !transferTarget) return;
    try {
      await apiFetch(`/workspaces/${workspaceId}/transfer-ownership`, {
        method: 'POST',
        body: { newOwnerUserId: transferTarget.userId },
      });
      pushToast(`Ownership transferred to ${transferTarget.user.name}`, 'success');
      await reloadWorkspaces();
      await loadData();
    } catch (err) {
      pushToast(
        err instanceof ApiError ? err.message : 'Unable to transfer ownership',
        'error',
      );
    }
  };

  const copyLink = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      pushToast('Invitation link copied to clipboard', 'success');
    } catch {
      pushToast('Copy failed; select the link text manually', 'error');
    }
  };

  if (loading) {
    return (
      <div className="p-6 text-sm text-[hsl(var(--muted-foreground))]">
        Loading workspace members...
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-6">
        <div
          role="alert"
          className="rounded-lg border border-red-500/40 bg-red-500/10 p-4 text-sm text-red-700 dark:text-red-300"
        >
          {error}
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6 p-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Members & Invitations</h1>
        <p className="mt-1 text-sm text-[hsl(var(--muted-foreground))]">
          Manage team roles, workspace access, and shareable invitation links.
        </p>
      </div>

      {/* Invite teammate card */}
      {canManageInvites && (
        <section className="rounded-lg border bg-[hsl(var(--card))] p-5">
          <div className="flex items-center gap-2">
            <UserPlus className="h-4 w-4 text-[hsl(var(--primary))]" />
            <h2 className="text-sm font-semibold">Invite teammate</h2>
          </div>
          <p className="mt-1 text-xs text-[hsl(var(--muted-foreground))]">
            Generates a secure, single-use invitation link bound to the recipient&apos;s email.
          </p>

          <form
            onSubmit={(e) => void handleCreateInvite(e)}
            className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end"
          >
            <div className="flex-1">
              <Input
                label="Teammate email"
                type="email"
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="teammate@company.com"
                required
              />
            </div>

            <div className="space-y-1.5 sm:w-36">
              <label htmlFor="invite-role" className="block text-sm font-medium">
                Role
              </label>
              <select
                id="invite-role"
                value={inviteRole}
                onChange={(e) =>
                  setInviteRole(e.target.value as 'ADMIN' | 'EDITOR' | 'VIEWER')
                }
                className="h-9 w-full rounded-md border bg-[hsl(var(--background))] px-2.5 text-sm"
              >
                <option value="EDITOR">EDITOR</option>
                <option value="VIEWER">VIEWER</option>
                {myRole === 'OWNER' && <option value="ADMIN">ADMIN</option>}
              </select>
            </div>

            <Button type="submit" loading={inviting}>
              Generate link
            </Button>
          </form>

          {latestInviteUrl && (
            <div className="mt-4 rounded-md border bg-[hsl(var(--muted))] p-3">
              <p className="text-xs font-medium">Shareable invitation link (shown once):</p>
              <div className="mt-1.5 flex items-center gap-2">
                <input
                  readOnly
                  aria-label="Generated invitation link"
                  value={latestInviteUrl}
                  className="h-8 flex-1 rounded border bg-[hsl(var(--background))] px-2 text-xs font-mono"
                />
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => void copyLink(latestInviteUrl)}
                >
                  <Copy className="h-3.5 w-3.5" />
                  Copy
                </Button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Active members list */}
      <section className="rounded-lg border bg-[hsl(var(--card))]">
        <div className="border-b px-5 py-3.5">
          <h2 className="text-sm font-semibold">Workspace members ({members.length})</h2>
        </div>
        <div className="divide-y">
          {members.map((member) => {
            const isSelf = member.userId === user?.id;
            const canEditRole =
              !isSelf &&
              member.role !== 'OWNER' &&
              (myRole === 'OWNER' || (myRole === 'ADMIN' && member.role !== 'ADMIN'));

            const canRemove =
              member.role !== 'OWNER' &&
              (isSelf ||
                myRole === 'OWNER' ||
                (myRole === 'ADMIN' && member.role !== 'ADMIN'));

            const canTransfer = myRole === 'OWNER' && !isSelf;

            return (
              <div
                key={member.id}
                className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <Avatar
                    name={member.user.name}
                    color={member.user.avatarColor}
                    url={member.user.avatarUrl}
                  />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">
                      {member.user.name} {isSelf && <span className="text-xs opacity-60">(you)</span>}
                    </p>
                    <p className="truncate text-xs text-[hsl(var(--muted-foreground))]">
                      {member.user.email}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {canEditRole ? (
                    <select
                      aria-label={`Change role for ${member.user.email}`}
                      value={member.role}
                      onChange={(e) =>
                        void handleRoleChange(member.id, e.target.value as WorkspaceRole)
                      }
                      className="h-8 rounded-md border bg-[hsl(var(--background))] px-2 text-xs font-medium"
                    >
                      <option value="EDITOR">EDITOR</option>
                      <option value="VIEWER">VIEWER</option>
                      {myRole === 'OWNER' && <option value="ADMIN">ADMIN</option>}
                    </select>
                  ) : (
                    <RoleBadge role={member.role} />
                  )}

                  {canTransfer && (
                    <Button
                      size="sm"
                      variant="ghost"
                      title="Transfer workspace ownership"
                      onClick={() => setTransferTarget(member)}
                    >
                      <Crown className="h-3.5 w-3.5 text-amber-500" />
                    </Button>
                  )}

                  {canRemove && (
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={isSelf ? 'Leave workspace' : `Remove ${member.user.email}`}
                      onClick={() => setRemoveTarget(member)}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-red-500" />
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Pending invitations */}
      {canManageInvites && (
        <section className="rounded-lg border bg-[hsl(var(--card))]">
          <div className="border-b px-5 py-3.5">
            <h2 className="text-sm font-semibold">
              Pending invitations ({invitations.length})
            </h2>
          </div>
          {invitations.length === 0 ? (
            <p className="px-5 py-6 text-xs text-[hsl(var(--muted-foreground))]">
              No pending invitations.
            </p>
          ) : (
            <div className="divide-y">
              {invitations.map((inv) => (
                <div
                  key={inv.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-3"
                >
                  <div>
                    <p className="text-sm font-medium">{inv.email}</p>
                    <p className="text-xs text-[hsl(var(--muted-foreground))]">
                      Expires {new Date(inv.expiresAt).toLocaleDateString()} • Invited by{' '}
                      {inv.invitedBy.name}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <RoleBadge role={inv.role} />
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => void handleRevokeInvite(inv.id)}
                    >
                      Revoke
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      <ConfirmDialog
        open={Boolean(removeTarget)}
        onClose={() => setRemoveTarget(null)}
        onConfirm={handleRemoveMember}
        title={
          removeTarget?.userId === user?.id ? 'Leave workspace?' : 'Remove workspace member?'
        }
        description={
          removeTarget?.userId === user?.id
            ? 'You will lose access to this workspace unless re-invited.'
            : `Remove ${removeTarget?.user.email ?? ''} from this workspace?`
        }
        confirmLabel={removeTarget?.userId === user?.id ? 'Leave' : 'Remove'}
      />

      <ConfirmDialog
        open={Boolean(transferTarget)}
        onClose={() => setTransferTarget(null)}
        onConfirm={handleTransferOwnership}
        variant="primary"
        title="Transfer workspace ownership?"
        description={`"${transferTarget?.user.name ?? ''}" will become the workspace OWNER and your role will change to ADMIN.`}
        confirmLabel="Transfer ownership"
      />
    </div>
  );
}
