import './index.css';
import { lazy, Suspense, useEffect } from 'react';
import { useAuthStore } from './store/authStore';
import { syncUserPermissions } from './pages/Login/query';

const HomeRoutesSlicer = lazy(() => import('./routes/HomeRoute/index'));

function App() {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const token = useAuthStore((s) => s.token);

  useEffect(() => {
    if (isAuthenticated && token) {
      void syncUserPermissions(token);
    }
  }, [isAuthenticated, token]);
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-base-200 flex items-center justify-center">
          <span className="loading loading-spinner loading-lg text-primary" />
        </div>
      }
    >
      <HomeRoutesSlicer />
    </Suspense>
  );
}

export default App;
