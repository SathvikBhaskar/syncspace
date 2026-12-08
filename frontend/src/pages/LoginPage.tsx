import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { Layers, Moon, Sun } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { useAuth } from '@/context/AuthContext';
import { useTheme } from '@/context/ThemeContext';
import { ApiError } from '@/lib/api';

export function LoginPage() {
  const { user, login, sessionExpired, clearSessionExpired } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const redirectTo = searchParams.get('redirect') || '/workspaces';
  const showExpiredBanner = sessionExpired || searchParams.get('expired') === '1';

  if (user) {
    return <Navigate to={redirectTo} replace />;
  }

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (!email.trim() || !password) {
      setError('Please enter both your email and password.');
      return;
    }

    setSubmitting(true);
    try {
      await login(email.trim(), password);
      clearSessionExpired();
      navigate(redirectTo, { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to sign in right now.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col justify-between bg-[hsl(var(--background))] p-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-md bg-[hsl(var(--primary))] text-[hsl(var(--primary-foreground))]">
            <Layers className="h-4 w-4" />
          </div>
          <span className="font-semibold tracking-tight">SyncSpace</span>
        </div>
        <button
          type="button"
          onClick={toggleTheme}
          aria-label="Toggle color theme"
          className="inline-flex h-8 w-8 items-center justify-center rounded-md border hover:bg-[hsl(var(--muted))]"
        >
          {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
        </button>
      </div>

      <main className="mx-auto w-full max-w-sm">
        <div className="rounded-xl border bg-[hsl(var(--card))] p-6 shadow-sm">
          <h1 className="text-xl font-semibold tracking-tight">Sign in to SyncSpace</h1>
          <p className="mt-1 text-xs text-[hsl(var(--muted-foreground))]">
            Access your team workspaces, members, and projects.
          </p>

          {showExpiredBanner && (
            <div
              role="status"
              className="mt-4 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300"
            >
              Your session expired or was revoked. Please sign in again to continue.
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="mt-4 rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300"
            >
              {error}
            </div>
          )}

          <form onSubmit={(e) => void handleSubmit(e)} className="mt-5 space-y-4" noValidate>
            <Input
              label="Email"
              type="email"
              name="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@company.com"
              required
            />
            <Input
              label="Password"
              type="password"
              name="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter your password"
              required
            />
            <Button type="submit" className="w-full" loading={submitting}>
              Sign in
            </Button>
          </form>

          <p className="mt-5 text-center text-xs text-[hsl(var(--muted-foreground))]">
            Don&apos;t have an account?{' '}
            <Link
              to={`/register${redirectTo !== '/workspaces' ? `?redirect=${encodeURIComponent(redirectTo)}` : ''}`}
              className="font-medium text-[hsl(var(--primary))] hover:underline"
            >
              Create account
            </Link>
          </p>
        </div>
      </main>

      <footer className="text-center text-xs text-[hsl(var(--muted-foreground))]">
        SyncSpace Collaborative Workspace
      </footer>
    </div>
  );
}
