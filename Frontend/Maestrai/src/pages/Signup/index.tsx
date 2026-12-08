import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AuthSplitLayout } from '../../components/MaestraiBrand';
import { getReadableError } from '../Login/query';
import {
  useResendVerificationOtpMutation,
  useSignupMutation,
  useVerifyEmailOtpMutation,
  validateSignupForm,
} from './query';

function Signup() {
  const navigate = useNavigate();
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [verifyCode, setVerifyCode] = useState('');
  const [verificationEmail, setVerificationEmail] = useState<string | null>(null);
  const [signupWarning, setSignupWarning] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const clearFieldError = (field: string) => {
    if (fieldErrors[field]) {
      setFieldErrors((prev) => ({ ...prev, [field]: '' }));
    }
  };

  const signupMutation = useSignupMutation((result) => {
    if (result.requiresEmailVerification) {
      setVerifyCode('');
      setVerificationEmail(result.email);
      return;
    }
    if (result.emailVerificationError) {
      setSignupWarning(`Account created, but email verification could not start: ${result.emailVerificationError}`);
      return;
    }
    navigate('/login');
  });

  const verifyOtpMutation = useVerifyEmailOtpMutation(() => {
    navigate('/login');
  });

  const resendOtpMutation = useResendVerificationOtpMutation();

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    const validation = validateSignupForm({
      fullName,
      username,
      email,
      password,
      confirmPassword,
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
    setVerificationEmail(null);
    setSignupWarning('');
    signupMutation.mutate(validation.data);
  };

  const activeError =
    verifyOtpMutation.error ?? resendOtpMutation.error ?? signupMutation.error;

  return (
    <AuthSplitLayout
      heroTitle="Join Maestrai"
      heroSubtitle="Chat with web search, document search and agent tools."
    >
      <div className="space-y-4">
        <h2 className="text-2xl font-bold text-base-content">Sign up</h2>

        <form onSubmit={handleSubmit} className="space-y-3" noValidate>
          <label className="form-control w-full block">
            <div className="label pt-0 pb-1">
              <span className="label-text text-sm font-medium">Full name (optional)</span>
            </div>
            <input
              type="text"
              value={fullName}
              onChange={(e) => {
                setFullName(e.target.value);
                clearFieldError('fullName');
              }}
              className="input input-bordered bg-base-200 border-base-300 rounded-xl w-full"
            />
            {fieldErrors.fullName && (
              <span className="text-xs text-error mt-1 block">{fieldErrors.fullName}</span>
            )}
          </label>

          <label className="form-control w-full block">
            <div className="label pt-0 pb-1">
              <span className="label-text text-sm font-medium">Username</span>
            </div>
            <input
              type="text"
              value={username}
              onChange={(e) => {
                setUsername(e.target.value);
                clearFieldError('username');
              }}
              className="input input-bordered bg-base-200 border-base-300 rounded-xl w-full"
            />
            <div className="label pb-0 pt-1">
              <span className="label-text-alt text-base-content/60">
                3 to 50 characters: letters, numbers and underscore
              </span>
            </div>
            {fieldErrors.username && (
              <span className="text-xs text-error mt-1 block">{fieldErrors.username}</span>
            )}
          </label>

          <label className="form-control w-full block">
            <div className="label pt-0 pb-1">
              <span className="label-text text-sm font-medium">Email</span>
            </div>
            <input
              type="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                clearFieldError('email');
              }}
              className="input input-bordered bg-base-200 border-base-300 rounded-xl w-full"
            />
            {fieldErrors.email && (
              <span className="text-xs text-error mt-1 block">{fieldErrors.email}</span>
            )}
          </label>

          <label className="form-control w-full block">
            <div className="label pt-0 pb-1">
              <span className="label-text text-sm font-medium">Password</span>
            </div>
            <input
              type="password"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                clearFieldError('password');
              }}
              className="input input-bordered bg-base-200 border-base-300 rounded-xl w-full"
            />
            <div className="label pb-0 pt-1">
              <span className="label-text-alt text-base-content/60">
                8 to 100 chars: uppercase, lowercase, digit and special character
              </span>
            </div>
            {fieldErrors.password && (
              <span className="text-xs text-error mt-1 block">{fieldErrors.password}</span>
            )}
          </label>

          <label className="form-control w-full block">
            <div className="label pt-0 pb-1">
              <span className="label-text text-sm font-medium">Confirm password</span>
            </div>
            <input
              type="password"
              value={confirmPassword}
              onChange={(e) => {
                setConfirmPassword(e.target.value);
                clearFieldError('confirmPassword');
              }}
              className="input input-bordered bg-base-200 border-base-300 rounded-xl w-full"
            />
            {fieldErrors.confirmPassword && (
              <span className="text-xs text-error mt-1 block">{fieldErrors.confirmPassword}</span>
            )}
          </label>

          <button
            type="submit"
            disabled={signupMutation.isPending}
            className="btn btn-primary w-full rounded-xl font-semibold h-11 mt-1"
          >
            {signupMutation.isPending ? (
              <span className="loading loading-spinner loading-sm" />
            ) : (
              'Create account'
            )}
          </button>

          {Boolean(activeError) && (
            <div role="alert" className="alert alert-error rounded-xl py-2.5 px-3 text-xs">
              <span>{getReadableError(activeError, 'Sign up failed. Please check your details.')}</span>
            </div>
          )}
          {signupWarning && (
            <div role="alert" className="alert alert-warning rounded-xl py-2.5 px-3 text-xs">
              <span>{signupWarning}</span>
              <button type="button" className="btn btn-xs" onClick={() => navigate('/login')}>Continue to login</button>
            </div>
          )}
        </form>

        {/* Verify your email (only shown when email verification OTP is active) */}
        {verificationEmail && (
          <div className="card bg-base-100 border border-base-300 rounded-2xl p-4 space-y-3">
            <div>
              <h3 className="text-sm font-bold text-base-content">Verify your email</h3>
              <p className="text-xs text-base-content/60">
                Enter the 6-digit code sent to {verificationEmail}.
              </p>
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                maxLength={6}
                placeholder="000000"
                value={verifyCode}
                onChange={(e) => setVerifyCode(e.target.value)}
                className="input input-bordered bg-base-200 border-base-300 rounded-xl w-full font-mono"
              />
              <button
                type="button"
                disabled={verifyOtpMutation.isPending}
                onClick={() =>
                  verifyOtpMutation.mutate({ email: verificationEmail, code: verifyCode })
                }
                className="btn btn-primary rounded-xl px-5 font-medium"
              >
                {verifyOtpMutation.isPending ? (
                  <span className="loading loading-spinner loading-xs" />
                ) : (
                  'Verify'
                )}
              </button>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={resendOtpMutation.isPending}
                onClick={() => resendOtpMutation.mutate(verificationEmail)}
                className="btn btn-sm bg-base-100 border-base-300 hover:bg-base-200 rounded-xl font-medium"
              >
                {resendOtpMutation.isPending ? 'Sending...' : 'Resend code'}
              </button>
              {resendOtpMutation.isSuccess && (
                <span className="text-xs text-success">Code sent.</span>
              )}
            </div>
          </div>
        )}

        <Link
          to="/login"
          className="btn w-full bg-base-100 border-base-300 hover:bg-base-200 rounded-xl font-medium h-11"
        >
          I already have an account
        </Link>
      </div>
    </AuthSplitLayout>
  );
}

export default Signup;
