// src/HOCS/AuthHOC.tsx
import { type ComponentType, useEffect, useState } from "react";
import { Navigate } from "react-router-dom";
import { useAuthStore } from "../store/authStore";
import { useAuthSessionQuery } from "../api/auth/query";

export const withAuth = <P extends object>(
  Component: ComponentType<P>
) => {
  const Wrapper = (props: P) => {
    const { user, isAuthenticated, setUser, setPermissions, logout } = useAuthStore();
    const [loading, setLoading] = useState(true);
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
        setLoading(false);
      } else if (sessionQuery.isError) {
        const errorStatus = (sessionQuery.error as { status?: number }).status;
        if (errorStatus === 401) logout();
        setLoading(false);
      }
    }, [sessionQuery.data, sessionQuery.error, sessionQuery.isError, setPermissions, setUser, logout]);

    useEffect(() => {
      setLoading(sessionQuery.isLoading && !user);
    }, [sessionQuery.isLoading, user]);

    if (loading) {
      return (
        <div className="min-h-screen flex items-center justify-center">
          <div className="flex flex-col items-center gap-3">
            <div className="w-8 h-8 border-4 border-blue-500 border-t-transparent rounded-full animate-spin" />
            <p className="text-sm text-gray-500">Verifying session...</p>
          </div>
        </div>
      );
    }

    if (!isAuthenticated || !user) {
      return <Navigate to="/login" replace />;
    }

    return <Component {...props} />;
  };

  Wrapper.displayName = `withAuth(${Component.displayName || Component.name || 'Component'})`;
  return Wrapper;
};

// ✅ Keep old name for backward compatibility
export default withAuth;