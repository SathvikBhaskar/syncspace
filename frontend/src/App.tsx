import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from '@/components/AppShell';
import { ProtectedRoute } from '@/components/ProtectedRoute';
import { AuthProvider } from '@/context/AuthContext';
import { ThemeProvider } from '@/context/ThemeContext';
import { ToastProvider } from '@/context/ToastContext';
import { AcceptInvitationPage } from '@/pages/AcceptInvitationPage';
import { DocumentEditorPage } from '@/pages/DocumentEditorPage';
import { LoginPage } from '@/pages/LoginPage';
import { ProfileSettingsPage } from '@/pages/ProfileSettingsPage';
import { RegisterPage } from '@/pages/RegisterPage';
import { WorkspaceMembersPage } from '@/pages/WorkspaceMembersPage';
import { WorkspaceOverviewPage } from '@/pages/WorkspaceOverviewPage';
import { WorkspaceSettingsPage } from '@/pages/WorkspaceSettingsPage';
import { WorkspacesIndexPage } from '@/pages/WorkspacesIndexPage';

export function App() {
  return (
    <ThemeProvider>
      <ToastProvider>
        <AuthProvider>
          <BrowserRouter>
            <Routes>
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
                </Route>
              </Route>

              <Route path="*" element={<Navigate to="/workspaces" replace />} />
            </Routes>
          </BrowserRouter>
        </AuthProvider>
      </ToastProvider>
    </ThemeProvider>
  );
}

export default App;
