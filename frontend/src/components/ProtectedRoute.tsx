import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '@/context/AuthContext';

export function ProtectedRoute() {
  const { user, loading, sessionExpired } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[hsl(var(--background))]">
        <div className="text-sm text-[hsl(var(--muted-foreground))]">Restoring session...</div>
      </div>
    );
  }

  if (!user) {
    const redirect = encodeURIComponent(`${location.pathname}${location.search}`);
    const expiredParam = sessionExpired ? '&expired=1' : '';
    return <Navigate to={`/login?redirect=${redirect}${expiredParam}`} replace />;
  }

  return <Outlet />;
}
