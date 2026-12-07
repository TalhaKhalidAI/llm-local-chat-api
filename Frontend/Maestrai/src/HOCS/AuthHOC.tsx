// src/HOCS/AuthHOC.tsx
import { type ComponentType, useEffect, useState } from "react";
import { Navigate } from "react-router-dom";
import { useAuthStore } from "../store/authStore";
import { http } from "../api/http/https";

export const withAuth = <P extends object>(
  Component: ComponentType<P>
) => {
  const Wrapper = (props: P) => {
    const { user, isAuthenticated, setAuth, logout } = useAuthStore();
    const [loading, setLoading] = useState(true);
    // src/HOCS/AuthHOC.tsx
    useEffect(() => {
      const validateSession = async () => {
        try {
          console.log('🔍 Validating session...');
          
          const response = await http.get<any>('/users/users_config/me');
          
          // Prevent fake-auth if the server accidentally returns HTML (e.g. 200 OK from SPA server)
          if (!response || !response.id) {
            throw new Error("Invalid session data received");
          }

          setAuth({
            id: response.id,
            email: response.email || '',
            name: response.name,
            role: response.user_role || response.role || '',
            permissions: response.permissions
          });
          console.log('✅ Auth set successfully');
        } catch (err: any) {
          console.error('❌ Session validation failed:', err);
          
          if (err?.status === 401 || err.message === "Invalid session data received") {
            logout();
          }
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

export const hocComponent = withAuth;