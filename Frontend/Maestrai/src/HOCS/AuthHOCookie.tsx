// src/HOCS/AuthHOC.tsx
import { type ComponentType, useEffect, useState } from "react";
import { Navigate } from "react-router-dom";
import { useAuthStore } from "../store/authStore";
import { http } from "../api/http/https";

export const withAuth = <P extends object>(
  Component: ComponentType<P>
) => {
  const Wrapper = (props: P) => {
    const { user, isAuthenticated, setUser, logout } = useAuthStore();
    const [loading, setLoading] = useState(true);

    useEffect(() => {
      // If user already exists in store, skip validation
      if (user) {
        setLoading(false);
        return;
      }

      const validateSession = async () => {
        try {
          // ✅ Cookie sent automatically (withCredentials: true)
          const response = await http.get<{
            id: number;
            username: string;
            email: string;
            full_name: string | null;
            user_role: string;
            is_active: boolean;
            disabled: boolean;
          }>('/app/v1/users/me');
          setUser({
            ...response,
            name: response.full_name || response.username,
            role: response.user_role,
          });
        } catch {
          logout();
        } finally {
          setLoading(false);
        }
      };

      validateSession();
    }, []);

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