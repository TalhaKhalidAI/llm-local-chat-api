import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AuthSplitLayout } from '../../components/MaestraiBrand';
import { useAuthStore } from '../../store/authStore';
import {
  getReadableError,
  useLoginMutation,
  useResendTwoStepMutation,
  useVerifyTwoStepMutation,
  validateLoginForm,
} from './query';
import type { LoginSessionResult } from './schema';

function Login() {
  const navigate = useNavigate();
  const setAuth = useAuthStore((s) => s.setAuth);

  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [keepSignedIn, setKeepSignedIn] = useState(false);
  const [twoStepCode, setTwoStepCode] = useState('');
  const [pendingSession, setPendingSession] = useState<LoginSessionResult | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const completeLogin = (data: LoginSessionResult) => {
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
    navigate('/chat');
  };

  const loginMutation = useLoginMutation((data) => {
    if (data.mfaEnabled) {
      setTwoStepCode('');
      setPendingSession(data);
      return;
    }
    completeLogin(data);
  });

  const verifyMutation = useVerifyTwoStepMutation(() => {
    if (pendingSession) {
      completeLogin(pendingSession);
    }
  });

  const resendMutation = useResendTwoStepMutation();

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    const validation = validateLoginForm({
      identifier,
      password,
      keepSignedIn,
      twoStepCode,
    });

    if (!validation.success) {
      const nextErrors: Record<string, string> = {};
      for (const issue of validation.error.issues) {
        const field = String(issue.path[0] ?? 'general');
        if (!nextErrors[field]) {
          nextErrors[field] = issue.message;
        }
      }
      setFieldErrors(nextErrors);
      return;
    }

    setFieldErrors({});
    setPendingSession(null);
    loginMutation.mutate(validation.data);
  };

  const activeError = verifyMutation.error ?? loginMutation.error;

  return (
    <AuthSplitLayout
      heroTitle="Maestrai"
      heroSubtitle="Chat with web search, document search and agent tools."
    >
      <div className="space-y-5">
        <div className="flex items-center justify-between">
          <h2 className="text-2xl font-bold text-base-content">Sign in</h2>
          <Link to="/admin/login" className="text-xs text-primary hover:underline font-medium">
            Admin console
          </Link>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <label className="form-control w-full block">
            <div className="label pt-0 pb-1">
              <span className="label-text text-sm font-medium text-base-content">
                Username or email
              </span>
            </div>
            <input
              type="text"
              value={identifier}
              onChange={(e) => {
                setIdentifier(e.target.value);
                if (fieldErrors.identifier) {
                  setFieldErrors((prev) => ({ ...prev, identifier: '' }));
                }
              }}
              className="input input-bordered bg-base-200 border-base-300 rounded-xl w-full"
            />
            {fieldErrors.identifier && (
              <span className="text-xs text-error mt-1 block">{fieldErrors.identifier}</span>
            )}
          </label>

          <label className="form-control w-full block">
            <div className="label pt-0 pb-1">
              <span className="label-text text-sm font-medium text-base-content">Password</span>
            </div>
            <input
              type="password"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                if (fieldErrors.password) {
                  setFieldErrors((prev) => ({ ...prev, password: '' }));
                }
              }}
              className="input input-bordered bg-base-200 border-base-300 rounded-xl w-full"
            />
            {fieldErrors.password && (
              <span className="text-xs text-error mt-1 block">{fieldErrors.password}</span>
            )}
          </label>

          <label className="flex items-center gap-2.5 cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={keepSignedIn}
              onChange={(e) => setKeepSignedIn(e.target.checked)}
              className="checkbox checkbox-sm checkbox-primary rounded"
            />
            <span className="text-sm text-base-content">Keep me signed in</span>
          </label>

          <button
            type="submit"
            disabled={loginMutation.isPending}
            className="btn btn-primary w-full rounded-xl font-semibold text-sm h-11"
          >
            {loginMutation.isPending ? (
              <span className="loading loading-spinner loading-sm" />
            ) : (
              'Sign in'
            )}
          </button>

          {Boolean(activeError) && (
            <div role="alert" className="alert alert-error rounded-xl py-2.5 px-3 text-xs">
              <span>{getReadableError(activeError, 'Sign in failed. Please check your credentials.')}</span>
            </div>
          )}
        </form>

        {/* Two-step check card (only shown when 2FA/MFA is enabled for this account) */}
        {pendingSession && (
          <div className="card bg-base-100 border border-base-300 rounded-2xl p-4 space-y-3">
            <div>
              <h3 className="text-sm font-bold text-base-content">Two-step check</h3>
              <p className="text-xs text-base-content/60">
                {pendingSession.mfaMethod === 'email'
                  ? `Enter the 6-digit code sent to ${pendingSession.user.email}.`
                  : 'Enter the 6-digit code from your authenticator app.'}
              </p>
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                maxLength={6}
                placeholder="000000"
                value={twoStepCode}
                onChange={(e) => setTwoStepCode(e.target.value)}
                className="input input-bordered bg-base-200 border-base-300 rounded-xl w-full font-mono"
              />
              <button
                type="button"
                disabled={verifyMutation.isPending}
                onClick={() =>
                  verifyMutation.mutate({
                    code: twoStepCode,
                    email: pendingSession.user.email,
                    token: pendingSession.token,
                    mfaMethod: pendingSession.mfaMethod,
                  })
                }
                className="btn btn-primary rounded-xl px-5 font-medium"
              >
                {verifyMutation.isPending ? (
                  <span className="loading loading-spinner loading-xs" />
                ) : (
                  'Verify'
                )}
              </button>
            </div>
            {pendingSession.mfaMethod === 'email' && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={resendMutation.isPending}
                  onClick={() => resendMutation.mutate(pendingSession.token)}
                  className="btn btn-sm bg-base-100 border-base-300 hover:bg-base-200 rounded-xl font-medium"
                >
                  {resendMutation.isPending ? 'Sending...' : 'Resend code'}
                </button>
                {resendMutation.isSuccess && (
                  <span className="text-xs text-success">Code sent.</span>
                )}
              </div>
            )}
          </div>
        )}

        <Link
          to="/signup"
          className="btn w-full bg-base-100 border-base-300 hover:bg-base-200 rounded-xl font-medium h-11"
        >
          Create account
        </Link>
      </div>
    </AuthSplitLayout>
  );
}

export default Login;