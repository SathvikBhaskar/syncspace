import { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ChunkErrorBoundary, PageLoader } from '@/components/ChunkErrorBoundary';
import { ProtectedRoute } from '@/components/ProtectedRoute';
import { AuthProvider } from '@/context/AuthContext';
import { ThemeProvider } from '@/context/ThemeContext';
import { ToastProvider } from '@/context/ToastContext';

const LandingPage = lazy(() =>
  import('@/pages/LandingPage').then((m) => ({ default: m.LandingPage })),
);
const LoginPage = lazy(() =>
  import('@/pages/LoginPage').then((m) => ({ default: m.LoginPage })),
);
const RegisterPage = lazy(() =>
  import('@/pages/RegisterPage').then((m) => ({ default: m.RegisterPage })),
);
const AcceptInvitationPage = lazy(() =>
  import('@/pages/AcceptInvitationPage').then((m) => ({
    default: m.AcceptInvitationPage,
  })),
);
const ProfileSettingsPage = lazy(() =>
  import('@/pages/ProfileSettingsPage').then((m) => ({
    default: m.ProfileSettingsPage,
  })),
);
const AppShell = lazy(() =>
  import('@/components/AppShell').then((m) => ({ default: m.AppShell })),
);
const WorkspacesIndexPage = lazy(() =>
  import('@/pages/WorkspacesIndexPage').then((m) => ({
    default: m.WorkspacesIndexPage,
  })),
);
const WorkspaceOverviewPage = lazy(() =>
  import('@/pages/WorkspaceOverviewPage').then((m) => ({
    default: m.WorkspaceOverviewPage,
  })),
);
const WorkspaceMembersPage = lazy(() =>
  import('@/pages/WorkspaceMembersPage').then((m) => ({
    default: m.WorkspaceMembersPage,
  })),
);
const WorkspaceSettingsPage = lazy(() =>
  import('@/pages/WorkspaceSettingsPage').then((m) => ({
    default: m.WorkspaceSettingsPage,
  })),
);
const DocumentEditorPage = lazy(() =>
  import('@/pages/DocumentEditorPage').then((m) => ({
    default: m.DocumentEditorPage,
  })),
);
const BoardsListPage = lazy(() =>
  import('@/pages/BoardsListPage').then((m) => ({ default: m.BoardsListPage })),
);
const BoardDetailPage = lazy(() =>
  import('@/pages/BoardDetailPage').then((m) => ({ default: m.BoardDetailPage })),
);
const MyTasksPage = lazy(() =>
  import('@/pages/MyTasksPage').then((m) => ({ default: m.MyTasksPage })),
);
const NotificationsPage = lazy(() =>
  import('@/pages/NotificationsPage').then((m) => ({
    default: m.NotificationsPage,
  })),
);
const WorkspaceActivityPage = lazy(() =>
  import('@/pages/WorkspaceActivityPage').then((m) => ({
    default: m.WorkspaceActivityPage,
  })),
);

export function App() {
  return (
    <ThemeProvider>
      <ToastProvider>
        <AuthProvider>
          <BrowserRouter>
            <ChunkErrorBoundary>
              <Suspense fallback={<PageLoader label="Loading view…" />}>
                <Routes>
                  <Route path="/" element={<LandingPage />} />
                  <Route path="/login" element={<LoginPage />} />
                  <Route path="/register" element={<RegisterPage />} />
                  <Route path="/invitations/accept" element={<AcceptInvitationPage />} />

                  <Route element={<ProtectedRoute />}>
                    <Route path="/profile" element={<ProfileSettingsPage />} />
                    <Route element={<AppShell />}>
                      <Route path="/workspaces" element={<WorkspacesIndexPage />} />
                      <Route
                        path="/workspaces/:workspaceId"
                        element={<WorkspaceOverviewPage />}
                      />
                      <Route
                        path="/workspaces/:workspaceId/members"
                        element={<WorkspaceMembersPage />}
                      />
                      <Route
                        path="/workspaces/:workspaceId/settings"
                        element={<WorkspaceSettingsPage />}
                      />
                      <Route
                        path="/workspaces/:workspaceId/documents/:documentId"
                        element={<DocumentEditorPage />}
                      />
                      <Route
                        path="/workspaces/:workspaceId/boards"
                        element={<BoardsListPage />}
                      />
                      <Route
                        path="/workspaces/:workspaceId/boards/:boardId"
                        element={<BoardDetailPage />}
                      />
                      <Route
                        path="/workspaces/:workspaceId/my-tasks"
                        element={<MyTasksPage />}
                      />
                      <Route
                        path="/workspaces/:workspaceId/notifications"
                        element={<NotificationsPage />}
                      />
                      <Route
                        path="/workspaces/:workspaceId/activity"
                        element={<WorkspaceActivityPage />}
                      />
                    </Route>
                  </Route>

                  <Route path="*" element={<Navigate to="/workspaces" replace />} />
                </Routes>
              </Suspense>
            </ChunkErrorBoundary>
          </BrowserRouter>
        </AuthProvider>
      </ToastProvider>
    </ThemeProvider>
  );
}

export default App;
