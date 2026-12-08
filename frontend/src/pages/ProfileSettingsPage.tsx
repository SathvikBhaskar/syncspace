import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { Avatar } from '@/components/ui/Avatar';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { ApiError, apiFetch } from '@/lib/api';
import type { User } from '@/types/api';

const COLOR_PRESETS = [
  '#2563eb',
  '#7c3aed',
  '#059669',
  '#d97706',
  '#dc2626',
  '#0891b2',
  '#4f46e5',
];

export function ProfileSettingsPage() {
  const { user, setUser, logout, logoutAll } = useAuth();
  const { pushToast } = useToast();

  const [name, setName] = useState(user?.name ?? '');
  const [avatarColor, setAvatarColor] = useState(user?.avatarColor ?? '#2563eb');
  const [avatarUrl, setAvatarUrl] = useState(user?.avatarUrl ?? '');
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);

  if (!user) return null;

  const handleProfileSave = async (event: FormEvent) => {
    event.preventDefault();
    setProfileError(null);
    if (name.trim().length < 2) {
      setProfileError('Display name must be at least 2 characters.');
      return;
    }

    setProfileSaving(true);
    try {
      const updated = await apiFetch<User>('/users/me', {
        method: 'PATCH',
        body: {
          name: name.trim(),
          avatarColor,
          avatarUrl: avatarUrl.trim() === '' ? null : avatarUrl.trim(),
        },
      });
      setUser(updated);
      pushToast('Profile updated', 'success');
    } catch (err) {
      setProfileError(err instanceof ApiError ? err.message : 'Unable to update profile.');
    } finally {
      setProfileSaving(false);
    }
  };

  const handlePasswordChange = async (event: FormEvent) => {
    event.preventDefault();
    setPasswordError(null);
    if (!currentPassword || !newPassword) {
      setPasswordError('Please fill out both current and new passwords.');
      return;
    }

    setPasswordSaving(true);
    try {
      await apiFetch<{ success: true; revokedSessions: number }>('/users/me/password', {
        method: 'PATCH',
        body: { currentPassword, newPassword },
      });
      pushToast('Password changed. Please sign in again.', 'success');
      await logout();
    } catch (err) {
      setPasswordError(err instanceof ApiError ? err.message : 'Unable to change password.');
    } finally {
      setPasswordSaving(false);
    }
  };

  return (
    <div className="mx-auto max-w-2xl space-y-6 p-6">
      <div className="flex items-center justify-between">
        <div>
          <Link
            to="/workspaces"
            className="inline-flex items-center gap-1.5 text-xs text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to workspaces
          </Link>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight">Profile & Security</h1>
        </div>
      </div>

      <section className="rounded-lg border bg-[hsl(var(--card))] p-6">
        <div className="flex items-center gap-4 border-b pb-5">
          <Avatar name={name || user.name} color={avatarColor} url={avatarUrl || null} size="lg" />
          <div>
            <p className="font-medium">{user.name}</p>
            <p className="text-xs text-[hsl(var(--muted-foreground))]">{user.email}</p>
          </div>
        </div>

        {profileError && (
          <div
            role="alert"
            className="mt-4 rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300"
          >
            {profileError}
          </div>
        )}

        <form onSubmit={(e) => void handleProfileSave(e)} className="mt-5 space-y-4">
          <Input
            label="Display name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />

          <div className="space-y-1.5">
            <span className="block text-sm font-medium">Avatar color</span>
            <div className="flex flex-wrap gap-2">
              {COLOR_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setAvatarColor(preset)}
                  aria-label={`Select color ${preset}`}
                  style={{ backgroundColor: preset }}
                  className={`h-7 w-7 rounded-full border-2 transition-transform ${
                    avatarColor.toLowerCase() === preset
                      ? 'scale-110 border-[hsl(var(--foreground))]'
                      : 'border-transparent'
                  }`}
                />
              ))}
            </div>
          </div>

          <Input
            label="Avatar image URL (optional)"
            value={avatarUrl}
            onChange={(e) => setAvatarUrl(e.target.value)}
            placeholder="https://example.com/avatar.png"
            hint="Leave blank to use your color initials badge."
          />

          <div className="flex justify-end">
            <Button type="submit" loading={profileSaving}>
              Save profile
            </Button>
          </div>
        </form>
      </section>

      <section className="rounded-lg border bg-[hsl(var(--card))] p-6">
        <h2 className="text-base font-semibold">Change password</h2>
        <p className="mt-1 text-xs text-[hsl(var(--muted-foreground))]">
          Changing your password revokes all active refresh sessions across devices.
        </p>

        {passwordError && (
          <div
            role="alert"
            className="mt-4 rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300"
          >
            {passwordError}
          </div>
        )}

        <form onSubmit={(e) => void handlePasswordChange(e)} className="mt-4 space-y-4">
          <Input
            label="Current password"
            type="password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            required
          />
          <Input
            label="New password"
            type="password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            hint="Minimum 8 chars with uppercase, lowercase, and digit."
            required
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => void logoutAll()}
            >
              Sign out all devices
            </Button>
            <Button type="submit" loading={passwordSaving}>
              Update password
            </Button>
          </div>
        </form>
      </section>
    </div>
  );
}
