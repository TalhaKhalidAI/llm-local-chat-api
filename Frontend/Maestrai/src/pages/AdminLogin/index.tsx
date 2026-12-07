import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AuthSplitLayout } from '../../components/MaestraiBrand';
import { useAuthStore } from '../../store/authStore';
import { getReadableError, useResendTwoStepMutation, useVerifyTwoStepMutation } from '../Login/query';
import type { LoginSessionResult } from '../Login/schema';
import { useAdminLoginMutation } from './query';

function AdminLogin() {
  const navigate = useNavigate();
  const setAuth = useAuthStore((s) => s.setAuth);
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [twoStepCode, setTwoStepCode] = useState('');
  const [pendingSession, setPendingSession] = useState<LoginSessionResult | null>(null);

  const completeAdminLogin = (data: LoginSessionResult) => {
    setAuth(data.token, data.refreshToken ?? '', {
      ...data.user,
      name: data.user.full_name || data.user.username,
      role: data.user.user_role,
      is_admin: data.isAdmin,
      permissions: data.permissions,
      referred_account_ids: data.referredAccountIds,
      mfa_enabled: data.mfaEnabled,
      mfa_method: data.mfaMethod,
    });
    navigate('/admin/overview');
  };

  const adminLoginMutation = useAdminLoginMutation((data) => {
    if (data.mfaEnabled) {
      setTwoStepCode('');
      setPendingSession(data);
      return;
    }
    completeAdminLogin(data);
  });

  const verifyMutation = useVerifyTwoStepMutation(() => {
    if (pendingSession) {
      completeAdminLogin(pendingSession);
    }
  });

  const resendMutation = useResendTwoStepMutation();

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (pendingSession) {
      verifyMutation.mutate({
        code: twoStepCode,
        email: pendingSession.user.email,
        token: pendingSession.token,
        mfaMethod: pendingSession.mfaMethod,
      });
      return;
    }
    adminLoginMutation.mutate({ identifier, password, twoStepCode });
  };

  const activeError = verifyMutation.error ?? adminLoginMutation.error;
  const isSubmitting = adminLoginMutation.isPending || verifyMutation.isPending;

  return (
    <AuthSplitLayout
      heroTitle="Admin console"
      heroSubtitle="For the administrator and promoted users."
    >
      <div className="space-y-4">
        <div className="space-y-2">
          <span className="badge bg-secondary text-primary border-0 font-semibold text-xs px-3 py-2.5">
            Admin
          </span>
          <h2 className="text-2xl font-bold text-base-content">Admin sign in</h2>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <label className="form-control w-full block">
            <div className="label pt-0 pb-1">
              <span className="label-text text-sm font-medium">Username or email</span>
            </div>
            <input
              type="text"
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              className="input input-bordered bg-base-200 border-base-300 rounded-xl w-full"
            />
          </label>

          <label className="form-control w-full block">
            <div className="label pt-0 pb-1">
              <span className="label-text text-sm font-medium">Password</span>
            </div>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="input input-bordered bg-base-200 border-base-300 rounded-xl w-full"
            />
          </label>

          {pendingSession && (
            <label className="form-control w-full block">
              <div className="label pt-0 pb-1 flex justify-between items-center">
                <span className="label-text text-sm font-medium">Two-step code</span>
                {pendingSession.mfaMethod === 'email' && (
                  <button
                    type="button"
                    disabled={resendMutation.isPending}
                    onClick={() => resendMutation.mutate(pendingSession.token)}
                    className="text-xs text-primary hover:underline font-medium"
                  >
                    {resendMutation.isPending ? 'Sending...' : 'Resend code'}
                  </button>
                )}
              </div>
              <input
                type="text"
                maxLength={6}
                placeholder="000000"
                value={twoStepCode}
                onChange={(e) => setTwoStepCode(e.target.value)}
                className="input input-bordered bg-base-200 border-base-300 rounded-xl w-full font-mono"
              />
            </label>
          )}

          {Boolean(activeError) && (
            <div role="alert" className="alert alert-error rounded-xl py-2.5 px-3 text-xs">
              <span>{getReadableError(activeError, 'Admin sign in failed.')}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={isSubmitting}
            className="btn btn-primary w-full rounded-xl font-semibold h-11"
          >
            {isSubmitting ? (
              <span className="loading loading-spinner loading-sm" />
            ) : pendingSession ? (
              'Verify & continue'
            ) : (
              'Sign in to console'
            )}
          </button>
        </form>

        <p className="text-xs text-base-content/60 leading-relaxed">
          Uses the same account system. You only see the parts of the console your permissions allow.
        </p>

        <Link
          to="/login"
          className="btn w-full bg-base-100 border-base-300 hover:bg-base-200 rounded-xl font-medium h-11"
        >
          Back to user sign in
        </Link>
      </div>
    </AuthSplitLayout>
  );
}

export default AdminLogin;
