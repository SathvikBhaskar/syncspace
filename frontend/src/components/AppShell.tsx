import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Bell,
  ChevronDown,
  Kanban,
  Layers,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Settings,
  SquareCheckBig,
  Sun,
  User as UserIcon,
  Users,
} from 'lucide-react';
import { Link, NavLink, Outlet, useNavigate, useParams } from 'react-router-dom';
import { ChunkErrorBoundary, PageLoader } from '@/components/ChunkErrorBoundary';
import { CreateWorkspaceModal } from '@/components/CreateWorkspaceModal';
import { DocumentTree } from '@/components/DocumentTree';
import { NotificationBell } from '@/components/notifications/NotificationBell';

const CommandSearchModal = lazy(() =>
  import('@/components/search/CommandSearchModal').then((m) => ({
    default: m.CommandSearchModal,
  })),
);
import { Avatar } from '@/components/ui/Avatar';
import { RoleBadge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { useAuth } from '@/hooks/useAuth';
import { useTheme } from '@/hooks/useTheme';
import { apiFetch } from '@/lib/api';
import { cn } from '@/lib/utils';
import { WorkspaceSocketClient } from '@/lib/workspace-socket';
import type { Workspace } from '@/types/api';

export interface WorkspaceOutletContext {
  workspaces: Workspace[];
  activeWorkspace: Workspace | null;
  loadingWorkspaces: boolean;
  reloadWorkspaces: () => Promise<Workspace[]>;
  openCreateModal: () => void;
  socketClient: WorkspaceSocketClient;
}

export function AppShell() {
  const { user, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const { workspaceId } = useParams();
  const navigate = useNavigate();

  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [loadingWorkspaces, setLoadingWorkspaces] = useState(true);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [socketClient] = useState(() => new WorkspaceSocketClient());

  useEffect(() => {
    if (!user) return;
    socketClient.connect();
    return () => {
      socketClient.destroy();
    };
  }, [user, socketClient]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const reloadWorkspaces = useCallback(async (): Promise<Workspace[]> => {
    const list = await apiFetch<Workspace[]>('/workspaces');
    setWorkspaces(list);
    setLoadingWorkspaces(false);
    return list;
  }, []);

  useEffect(() => {
    let active = true;
    apiFetch<Workspace[]>('/workspaces')
      .then((list) => {
        if (active) setWorkspaces(list);
      })
      .finally(() => {
        if (active) setLoadingWorkspaces(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const activeWorkspace =
    workspaces.find((ws) => ws.id === workspaceId) ?? workspaces[0] ?? null;

  const handleCreated = (created: Workspace) => {
    setWorkspaces((prev) => [created, ...prev]);
    navigate(`/workspaces/${created.id}`);
  };

  const navLinkClass = ({ isActive }: { isActive: boolean }) =>
    cn(
      'flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm font-medium transition-colors',
      isActive
        ? 'bg-[hsl(var(--muted))] text-[hsl(var(--foreground))]'
        : 'text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--muted))] hover:text-[hsl(var(--foreground))]',
    );

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between">
      <div className="space-y-4">
        <div className="flex items-center justify-between px-2 pt-1">
          <Link to="/workspaces" className="flex items-center gap-2">
            <div className="flex h-7 w-7 items-center justify-center rounded-md bg-[hsl(var(--primary))] text-[hsl(var(--primary-foreground))]">
              <Layers className="h-4 w-4" />
            </div>
            {!sidebarCollapsed && (
              <span className="text-sm font-semibold tracking-tight">SyncSpace</span>
            )}
          </Link>
          <button
            type="button"
            onClick={() => setSidebarCollapsed((prev) => !prev)}
            aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="hidden rounded p-1 text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--muted))] md:inline-flex"
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen className="h-4 w-4" />
            ) : (
              <PanelLeftClose className="h-4 w-4" />
            )}
          </button>
        </div>

        {/* Workspace switcher */}
        {!sidebarCollapsed && (
          <div className="relative px-1">
            <button
              type="button"
              onClick={() => setSwitcherOpen((prev) => !prev)}
              aria-expanded={switcherOpen}
              aria-label="Switch workspace"
              className="flex w-full items-center justify-between rounded-md border bg-[hsl(var(--background))] px-2.5 py-2 text-left text-sm hover:bg-[hsl(var(--muted))]"
            >
              <span className="truncate font-medium">
                {activeWorkspace ? activeWorkspace.name : 'No workspace selected'}
              </span>
              <ChevronDown className="h-4 w-4 shrink-0 text-[hsl(var(--muted-foreground))]" />
            </button>

            {switcherOpen && (
              <div className="absolute left-1 right-1 z-30 mt-1 rounded-md border bg-[hsl(var(--card))] p-1 shadow-lg">
                <div className="max-h-48 overflow-y-auto space-y-0.5">
                  {workspaces.map((ws) => (
                    <button
                      key={ws.id}
                      type="button"
                      onClick={() => {
                        setSwitcherOpen(false);
                        setMobileMenuOpen(false);
                        navigate(`/workspaces/${ws.id}`);
                      }}
                      className={cn(
                        'flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-xs hover:bg-[hsl(var(--muted))]',
                        ws.id === activeWorkspace?.id && 'bg-[hsl(var(--muted))] font-medium',
                      )}
                    >
                      <span className="truncate">{ws.name}</span>
                      <RoleBadge role={ws.myRole} />
                    </button>
                  ))}
                  {workspaces.length === 0 && (
                    <p className="px-2 py-1.5 text-xs text-[hsl(var(--muted-foreground))]">
                      No workspaces yet
                    </p>
                  )}
                </div>
                <div className="mt-1 border-t pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setSwitcherOpen(false);
                      setCreateModalOpen(true);
                    }}
                    className="flex w-full items-center gap-1.5 rounded px-2 py-1.5 text-xs font-medium text-[hsl(var(--primary))] hover:bg-[hsl(var(--muted))]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    New workspace
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Navigation */}
        {activeWorkspace && (
          <nav aria-label="Workspace navigation" className="space-y-1 px-1">
            <NavLink
              to={`/workspaces/${activeWorkspace.id}`}
              end
              className={navLinkClass}
              onClick={() => setMobileMenuOpen(false)}
            >
              <LayoutDashboard className="h-4 w-4 shrink-0" />
              {!sidebarCollapsed && <span>Overview</span>}
            </NavLink>
            <NavLink
              to={`/workspaces/${activeWorkspace.id}/boards`}
              className={navLinkClass}
              onClick={() => setMobileMenuOpen(false)}
            >
              <Kanban className="h-4 w-4 shrink-0" />
              {!sidebarCollapsed && <span>Boards</span>}
            </NavLink>
            <NavLink
              to={`/workspaces/${activeWorkspace.id}/my-tasks`}
              className={navLinkClass}
              onClick={() => setMobileMenuOpen(false)}
            >
              <SquareCheckBig className="h-4 w-4 shrink-0" />
              {!sidebarCollapsed && <span>My Tasks</span>}
            </NavLink>
            <NavLink
              to={`/workspaces/${activeWorkspace.id}/activity`}
              className={navLinkClass}
              onClick={() => setMobileMenuOpen(false)}
            >
              <Activity className="h-4 w-4 shrink-0" />
              {!sidebarCollapsed && <span>Activity</span>}
            </NavLink>
            <NavLink
              to={`/workspaces/${activeWorkspace.id}/notifications`}
              className={navLinkClass}
              onClick={() => setMobileMenuOpen(false)}
            >
              <Bell className="h-4 w-4 shrink-0" />
              {!sidebarCollapsed && <span>Notifications</span>}
            </NavLink>
            <NavLink
              to={`/workspaces/${activeWorkspace.id}/members`}
              className={navLinkClass}
              onClick={() => setMobileMenuOpen(false)}
            >
              <Users className="h-4 w-4 shrink-0" />
              {!sidebarCollapsed && <span>Members & Invites</span>}
            </NavLink>
            <NavLink
              to={`/workspaces/${activeWorkspace.id}/settings`}
              className={navLinkClass}
              onClick={() => setMobileMenuOpen(false)}
            >
              <Settings className="h-4 w-4 shrink-0" />
              {!sidebarCollapsed && <span>Workspace Settings</span>}
            </NavLink>

            {!sidebarCollapsed && (
              <DocumentTree
                workspaceId={activeWorkspace.id}
                myRole={activeWorkspace.myRole}
                onNavigateItem={() => setMobileMenuOpen(false)}
              />
            )}
          </nav>
        )}
      </div>

      {/* Bottom quick action */}
      <div className="border-t pt-3 px-1">
        {!sidebarCollapsed && (
          <Button
            variant="secondary"
            size="sm"
            className="w-full justify-start"
            onClick={() => setCreateModalOpen(true)}
          >
            <Plus className="h-3.5 w-3.5" />
            Create workspace
          </Button>
        )}
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[hsl(var(--background))] text-[hsl(var(--foreground))]">
      {/* Desktop sidebar */}
      <aside
        aria-label="Workspace navigation sidebar"
        className={cn(
          'hidden border-r bg-[hsl(var(--card))] p-3 transition-all md:block shrink-0',
          sidebarCollapsed ? 'w-16' : 'w-64',
        )}
      >
        {sidebarContent}
      </aside>

      {/* Mobile sidebar overlay */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 flex md:hidden bg-black/50"
          onClick={() => setMobileMenuOpen(false)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setMobileMenuOpen(false);
          }}
        >
          <aside
            aria-label="Mobile workspace navigation"
            className="w-64 bg-[hsl(var(--card))] p-3 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            {sidebarContent}
          </aside>
        </div>
      )}

      <div className="flex flex-1 flex-col min-w-0">
        {/* Top bar */}
        <header className="flex h-14 items-center justify-between border-b bg-[hsl(var(--card))] px-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="rounded p-1.5 hover:bg-[hsl(var(--muted))] md:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>
            {activeWorkspace && (
              <div className="flex items-center gap-2">
                <span className="text-sm font-medium truncate max-w-[180px] sm:max-w-xs">
                  {activeWorkspace.name}
                </span>
                <RoleBadge role={activeWorkspace.myRole} />
              </div>
            )}
          </div>

          <div className="flex items-center gap-2">
            {activeWorkspace && (
              <button
                type="button"
                onClick={() => setSearchOpen(true)}
                aria-label="Global search"
                className="inline-flex h-8 items-center gap-2 rounded-md border px-2.5 text-xs text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--muted))]"
              >
                <Search className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Search...</span>
                <kbd className="hidden rounded border px-1 text-[10px] sm:inline">
                  Ctrl+K
                </kbd>
              </button>
            )}

            {user && (
              <NotificationBell
                socketClient={socketClient}
                activeWorkspaceId={activeWorkspace?.id}
              />
            )}

            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle color theme"
              className="inline-flex h-8 w-8 items-center justify-center rounded-md border hover:bg-[hsl(var(--muted))]"
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>

            {user && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setProfileMenuOpen((prev) => !prev)}
                  aria-expanded={profileMenuOpen}
                  aria-label="Open user menu"
                  className="flex items-center gap-2 rounded-md border px-2 py-1 hover:bg-[hsl(var(--muted))]"
                >
                  <Avatar name={user.name} color={user.avatarColor} url={user.avatarUrl} size="sm" />
                  <span className="hidden text-xs font-medium sm:inline">{user.name}</span>
                  <ChevronDown className="h-3.5 w-3.5 text-[hsl(var(--muted-foreground))]" />
                </button>

                {profileMenuOpen && (
                  <div className="absolute right-0 z-30 mt-1 w-52 rounded-md border bg-[hsl(var(--card))] p-1 shadow-lg">
                    <div className="border-b px-2.5 py-2">
                      <p className="text-xs font-medium truncate">{user.name}</p>
                      <p className="text-[11px] text-[hsl(var(--muted-foreground))] truncate">
                        {user.email}
                      </p>
                    </div>
                    <Link
                      to="/profile"
                      onClick={() => setProfileMenuOpen(false)}
                      className="mt-1 flex items-center gap-2 rounded px-2.5 py-1.5 text-xs hover:bg-[hsl(var(--muted))]"
                    >
                      <UserIcon className="h-3.5 w-3.5" />
                      Profile & Security
                    </Link>
                    <button
                      type="button"
                      onClick={() => {
                        setProfileMenuOpen(false);
                        void logout();
                      }}
                      className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-xs text-red-600 dark:text-red-400 hover:bg-[hsl(var(--muted))]"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      Sign out
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </header>

        <main className="flex-1 overflow-y-auto">
          <ChunkErrorBoundary>
            <Suspense fallback={<PageLoader label="Loading page…" />}>
              <Outlet
                context={
                  {
                    workspaces,
                    activeWorkspace,
                    loadingWorkspaces,
                    reloadWorkspaces,
                    openCreateModal: () => setCreateModalOpen(true),
                    socketClient,
                  } satisfies WorkspaceOutletContext
                }
              />
            </Suspense>
          </ChunkErrorBoundary>
        </main>
      </div>

      <CreateWorkspaceModal
        open={createModalOpen}
        onClose={() => setCreateModalOpen(false)}
        onCreated={handleCreated}
      />

      {searchOpen ? (
        <Suspense fallback={null}>
          <CommandSearchModal
            open={searchOpen}
            onClose={() => setSearchOpen(false)}
            workspaceId={activeWorkspace?.id}
          />
        </Suspense>
      ) : null}
    </div>
  );
}
