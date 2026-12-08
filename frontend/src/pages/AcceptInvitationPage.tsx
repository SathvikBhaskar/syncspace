import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { MailCheck, AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { ApiError, apiFetch } from '@/lib/api';
import type { WorkspaceRole } from '@/types/api';

interface AcceptResponse {
  workspace: { id: string; name: string; slug: string };
  membership: { id: string; role: WorkspaceRole; joinedAt: string };
}

export function AcceptInvitationPage() {
  const { user, loading } = useAuth();
  const { pushToast } = useToast();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') ?? '';

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const currentUrl = `/invitations/accept?token=${encodeURIComponent(token)}`;

  const handleAccept = async () => {
    if (!token) {
      setError('Invitation token is missing from the URL.');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const result = await apiFetch<AcceptResponse>('/invitations/accept', {
        method: 'POST',
        body: { token },
      });
      pushToast(`Joined "${result.workspace.name}" as ${result.membership.role}`, 'success');
      navigate(`/workspaces/${result.workspace.id}`, { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to accept invitation.');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[hsl(var(--background))]">
        <p className="text-sm text-[hsl(var(--muted-foreground))]">Checking session...</p>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-[hsl(var(--background))] p-6">
      <div className="w-full max-w-md rounded-xl border bg-[hsl(var(--card))] p-6 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[hsl(var(--muted))]">
            <MailCheck className="h-5 w-5 text-[hsl(var(--primary))]" />
          </div>
          <div>
            <h1 className="text-lg font-semibold">Workspace Invitation</h1>
            <p className="text-xs text-[hsl(var(--muted-foreground))]">
              Accept an invitation to collaborate in SyncSpace.
            </p>
          </div>
        </div>

        {!token ? (
          <div className="mt-5 flex items-start gap-2 rounded-md border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-700 dark:text-red-300">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>No invitation token was found in this link.</span>
          </div>
        ) : !user ? (
          <div className="mt-5 space-y-4">
            <p className="text-sm text-[hsl(var(--muted-foreground))]">
              Sign in or register using the invited email address to accept this workspace invitation.
            </p>
            <div className="flex gap-2">
              <Link to={`/login?redirect=${encodeURIComponent(currentUrl)}`} className="flex-1">
                <Button className="w-full">Sign in</Button>
              </Link>
              <Link to={`/register?redirect=${encodeURIComponent(currentUrl)}`} className="flex-1">
                <Button variant="secondary" className="w-full">
                  Create account
                </Button>
              </Link>
            </div>
          </div>
        ) : (
          <div className="mt-5 space-y-4">
            <p className="text-sm text-[hsl(var(--muted-foreground))]">
              Signed in as <strong className="text-[hsl(var(--foreground))]">{user.email}</strong>.
            </p>
            {error && (
              <div
                role="alert"
                className="rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300"
              >
                {error}
              </div>
            )}
            <div className="flex gap-2">
              <Button onClick={() => void handleAccept()} loading={submitting} className="flex-1">
                Accept invitation
              </Button>
              <Link to="/workspaces">
                <Button variant="secondary">Back to workspaces</Button>
              </Link>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
