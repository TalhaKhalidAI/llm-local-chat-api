import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useLogoutMutation } from '../api/auth/useLogoutMutation';
import { useAuthStore, usePermissions } from '../store/authStore';

export function MaestraiLogo({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <rect x="3" y="9" width="2.5" height="6" rx="1.25" />
      <rect x="8.5" y="4" width="2.5" height="16" rx="1.25" />
      <rect x="14" y="7" width="2.5" height="10" rx="1.25" />
      <rect x="19.5" y="10" width="2.5" height="4" rx="1.25" />
    </svg>
  );
}

interface AuthSplitLayoutProps {
  heroTitle: string;
  heroSubtitle: string;
  children: React.ReactNode;
}

/**
 * Shared 50/50 split authentication layout matching Login, Signup, and AdminLogin screens.
 */
export function AuthSplitLayout({ heroTitle, heroSubtitle, children }: AuthSplitLayoutProps) {
  return (
    <div className="min-h-screen bg-base-200 grid grid-cols-1 lg:grid-cols-2">
      <div className="bg-primary text-primary-content flex flex-col justify-end p-8 sm:p-12 lg:p-14 min-h-48 lg:min-h-screen">
        <div className="max-w-md space-y-3">
          <MaestraiLogo className="w-7 h-7 text-primary-content" />
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight">{heroTitle}</h1>
          <p className="text-sm sm:text-base text-primary-content/90">{heroSubtitle}</p>
        </div>
      </div>

      <div className="bg-base-200 flex items-center justify-center px-6 py-10 sm:px-12">
        <div className="w-full max-w-md">{children}</div>
      </div>
    </div>
  );
}

export type ShellVariant = 'app' | 'admin' | 'delegate';

interface NavItem {
  label: string;
  to: string;
  permission?: string;
}

const NAV_ITEMS: Record<ShellVariant, NavItem[]> = {
  app: [
    { label: 'Chat', to: '/chat' },
    { label: 'Describe image', to: '/describe-image' },
    { label: 'Projects', to: '/projects' },
    { label: 'Memory', to: '/memory' },
    { label: 'Usage', to: '/usage' },
    { label: 'Trash', to: '/trash' },
    { label: 'Security', to: '/security' },
  ],
  admin: [
    { label: 'Dashboard', to: '/admin/overview', permission: 'admin.users.view' },
    { label: 'Users', to: '/admin/users', permission: 'admin.users.view' },
    { label: 'Conversations', to: '/admin/conversations', permission: 'admin.users.view' },
    { label: 'Projects', to: '/admin/projects', permission: 'admin.users.view' },
    { label: 'Usage', to: '/admin/usage', permission: 'admin.users.view' },
    { label: 'Models and system', to: '/admin/models', permission: 'admin.models.view' },
  ],
  delegate: [
    { label: 'My assigned accounts', to: '/delegate' },
    { label: 'Their history', to: '/memory?scope=assigned', permission: 'admin.history.view' },
  ],
};

interface AppShellProps {
  variant?: ShellVariant;
  mobileTitle?: string;
  username?: string;
  rightPanel?: React.ReactNode;
  children: React.ReactNode;
}

/**
 * Shared DaisyUI responsive drawer shell for user app, admin console, and delegate views.
 */
export function AppShell({
  variant = 'app',
  mobileTitle,
  username,
  rightPanel,
  children,
}: AppShellProps) {
  const location = useLocation();
  const storeUsername = useAuthStore((s) => s.user?.username);
  const { isAdmin, hasPermission } = usePermissions();
  const logoutMutation = useLogoutMutation();

  const displayUsername = username ?? storeUsername ?? '[username]';
  const items = NAV_ITEMS[variant].filter((item) => !item.permission || hasPermission(item.permission));
  const canViewAdminUsers = isAdmin || hasPermission('admin.users.view');
  const canOpenAdmin = canViewAdminUsers || hasPermission('admin.models.view');
  const adminEntryPath = canViewAdminUsers ? '/admin/overview' : '/admin/models';
  const canOpenDelegate =
    hasPermission('refer.other_account.update') ||
    hasPermission('admin.users.view');
  const drawerId = `maestrai-drawer-${variant}`;

  const isActive = (to: string) => {
    const basePath = to.split('?')[0];
    if (basePath === '/chat' && location.pathname.startsWith('/chat')) return true;
    return location.pathname === basePath;
  };

  return (
    <div className="drawer lg:drawer-open min-h-screen bg-base-200">
      <input id={drawerId} type="checkbox" className="drawer-toggle" />

      <div className="drawer-content flex flex-col min-w-0">
        {/* Mobile header */}
        <header className="lg:hidden flex items-center gap-3 px-4 py-3 bg-base-100 border-b border-base-300 sticky top-0 z-20">
          <label htmlFor={drawerId} className="btn btn-sm bg-base-100 border-base-300 font-medium">
            Menu
          </label>
          <span className="font-semibold text-base text-base-content truncate">
            {mobileTitle || 'Maestrai'}
          </span>
        </header>

        <div className="flex-1 flex min-w-0">
          <main className="flex-1 min-w-0 p-4 sm:p-6 lg:p-8">{children}</main>
          {rightPanel && (
            <aside className="hidden xl:block w-80 shrink-0 border-l border-base-300 bg-base-100 p-5">
              {rightPanel}
            </aside>
          )}
        </div>
      </div>

      <div className="drawer-side z-30">
        <label htmlFor={drawerId} aria-label="close sidebar" className="drawer-overlay" />
        <aside className="w-56 min-h-full bg-base-100 border-r border-base-300 flex flex-col justify-between p-3">
          <div className="space-y-4">
            <div className="px-2 pt-2 space-y-1.5">
              <Link
                to="/chat"
                className="flex select-none items-center gap-2 font-bold text-base text-base-content"
              >
                <MaestraiLogo className="w-4 h-4 text-primary" />
                <span>Maestrai</span>
              </Link>
              {variant === 'admin' && (
                <span className="badge badge-sm bg-secondary text-primary border-0 font-semibold">
                  Admin console
                </span>
              )}
              {variant === 'delegate' && (
                <span className="badge badge-sm bg-secondary text-primary border-0 font-semibold">
                  Delegate
                </span>
              )}
            </div>

            <nav className="flex flex-col gap-1.5">
              {items.map((item) => {
                const active = isActive(item.to);
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    className={`btn btn-sm justify-start font-medium h-10 rounded-xl border ${
                      active
                        ? 'bg-secondary text-primary border-primary/25 hover:bg-secondary'
                        : 'bg-base-100 text-base-content border-base-300 hover:bg-base-200'
                    }`}
                  >
                    {item.label}
                  </Link>
                );
              })}
            </nav>
          </div>

          <div className="pt-4 space-y-2 border-t border-base-300/60">
            {variant === 'app' ? (
              <>
                {(canOpenAdmin || canOpenDelegate) && (
                  <div className="flex flex-wrap gap-1 px-1 pb-1">
                    {canOpenAdmin && (
                      <Link to={adminEntryPath} className="link link-hover text-xs text-base-content/60">
                        Admin console
                      </Link>
                    )}
                    {canOpenAdmin && canOpenDelegate && <span className="text-xs text-base-content/30">·</span>}
                    {canOpenDelegate && (
                      <Link to="/delegate" className="link link-hover text-xs text-base-content/60">
                        Delegate
                      </Link>
                    )}
                  </div>
                )}
                <p className="px-1 text-xs text-base-content/60 truncate">
                  Signed in as {displayUsername}
                </p>
                <button
                  type="button"
                  disabled={logoutMutation.isPending}
                  onClick={() => logoutMutation.mutate()}
                  className="btn btn-sm w-full justify-start bg-base-100 border-base-300 hover:bg-base-200 rounded-xl font-medium"
                >
                  {logoutMutation.isPending ? (
                    <span className="loading loading-spinner loading-xs" />
                  ) : (
                    'Log out'
                  )}
                </button>
              </>
            ) : (
              <Link
                to="/chat"
                className="btn btn-sm w-full justify-start bg-base-100 border-base-300 hover:bg-base-200 rounded-xl font-medium"
              >
                Back to app
              </Link>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}