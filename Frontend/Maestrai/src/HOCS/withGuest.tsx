// src/HOCS/withGuest.tsx
import { type ComponentType, useEffect, useState } from "react";
import { Navigate } from "react-router-dom";
import { useAuthStore } from "../store/authStore";
import { http } from "../api/http/https";

export const withGuest = <P extends object>(
  Component: ComponentType<P>
) => {
  const Wrapper = (props: P) => {
    const { user, isAuthenticated, setAuth } = useAuthStore();
    const [loading, setLoading] = useState(true);

    useEffect(() => {
      const checkSession = async () => {
        try {
          // ✅ If user already in store, redirect
          if (user) {
            setLoading(false);
            return;
          }

          // ✅ Check if cookie exists
          const response = await http.get<any>('/users/users_config/me');
          
          if (!response || !response.id) {
            throw new Error("Invalid session");
          }

          setAuth({
            id: response.id,
            email: response.email || '',
            name: response.name,
            // Normalize: API returns user_role, authStore expects role
            role: response.user_role || response.role || '',
            permissions: response.permissions
          });
        } catch {
          // Not logged in, stay on page
        } finally {
          setLoading(false);
        }
      };

      checkSession();
    }, []);

    if (loading) {
      return (
        <div className="min-h-screen flex items-center justify-center">
          <div className="animate-spin w-8 h-8 border-4 border-blue-500 border-t-transparent rounded-full" />
        </div>
      );
    }

    // ✅ If authenticated, redirect to dashboard
    if (isAuthenticated || user) {
      return <Navigate to="/calculator/dashboard" replace />;
    }

    return <Component {...props} />;
  };

  Wrapper.displayName = `withGuest(${Component.displayName || Component.name || 'Component'})`;
  return Wrapper;
};