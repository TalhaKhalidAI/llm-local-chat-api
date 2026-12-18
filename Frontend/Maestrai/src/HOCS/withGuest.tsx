import { type ComponentType, useEffect } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuthSessionQuery } from '../api/auth/query';
import { useAuthStore } from '../store/authStore';

export const withGuest = <P extends object>(Component: ComponentType<P>) => {
  const Wrapper = (props: P) => {
    const { user, isAuthenticated, setUser, setPermissions } = useAuthStore();
    const sessionQuery = useAuthSessionQuery();

    useEffect(() => {
      if (!sessionQuery.data) return;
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
    }, [sessionQuery.data, setPermissions, setUser]);

    if (sessionQuery.isLoading && !user) {
      return <div className="min-h-screen flex items-center justify-center">Checking session…</div>;
    }
    if (isAuthenticated || user) return <Navigate to="/chat" replace />;
    return <Component {...props} />;
  };

  Wrapper.displayName = `withGuest(${Component.displayName || Component.name || 'Component'})`;
  return Wrapper;
};
