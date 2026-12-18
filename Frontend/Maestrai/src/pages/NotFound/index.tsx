import { Link } from 'react-router-dom';
import { MaestraiLogo } from '../../components/MaestraiBrand';

function NotFound() {
  return (
    <div className="min-h-screen bg-base-200 flex items-center justify-center p-6">
      <div className="card bg-base-100 border border-base-300 rounded-2xl p-8 max-w-md w-full text-center space-y-4">
        <div className="flex justify-center">
          <div className="w-12 h-12 rounded-2xl bg-secondary text-primary flex items-center justify-center">
            <MaestraiLogo className="w-6 h-6" />
          </div>
        </div>
        <h1 className="text-5xl font-bold text-primary">404</h1>
        <h2 className="text-xl font-semibold text-base-content">Page not found</h2>
        <p className="text-sm text-base-content/60">
          The page you are looking for does not exist or has been moved.
        </p>
        <div className="flex justify-center gap-2 pt-2">
          <Link to="/chat" className="btn btn-primary rounded-xl">
            Go to Chat
          </Link>
          <Link to="/login" className="btn bg-base-100 border-base-300 rounded-xl">
            Sign in
          </Link>
        </div>
      </div>
    </div>
  );
}

export default NotFound;
