import { type ComponentType, useEffect } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuthSessionQuery } from '../api/auth/query';
import { useAuthStore } from '../store/authStore';

export const withAuth = <P extends object>(Component: ComponentType<P>) => {
  const Wrapper = (props: P) => {
    const { user, isAuthenticated, setUser, setPermissions, logout } = useAuthStore();
    const sessionQuery = useAuthSessionQuery();

    useEffect(() => {
      if (sessionQuery.data) {
        const { profile, permissions } = sessionQuery.data;
        setUser({
          ...profile,
          name: profile.full_name || profile.username,
          role: permissions.role,
          user_role: permissions.role,
          is_admin: permissions.is_admin,
          permissions: permissions.permissions,
          referred_account_ids: permissions.referred_account_ids,
        });
        setPermissions(
          permissions.permissions,
          permissions.referred_account_ids,
          permissions.is_admin,
          permissions.role,
        );
      } else if (sessionQuery.isError && (sessionQuery.error as { status?: number }).status === 401) {
        logout();
      }
    }, [sessionQuery.data, sessionQuery.error, sessionQuery.isError, setPermissions, setUser, logout]);

    if (sessionQuery.isLoading && !user) {
      return <div className="min-h-screen flex items-center justify-center">Verifying session…</div>;
    }
    if (!isAuthenticated || !user) return <Navigate to="/login" replace />;
    return <Component {...props} />;
  };

  Wrapper.displayName = `withAuth(${Component.displayName || Component.name || 'Component'})`;
  return Wrapper;
};

export const hocComponent = withAuth;
