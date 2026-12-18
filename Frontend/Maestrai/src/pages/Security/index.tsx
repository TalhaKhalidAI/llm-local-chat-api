import { useEffect, useState } from 'react';
import { AppShell } from '../../components/MaestraiBrand';
import { useLogoutMutation } from '../../api/auth/useLogoutMutation';
import { useAuthStore } from '../../store/authStore';
import {
  changePasswordSchema,
  securityProfileFormSchema,
} from './schema';
import {
  useChangePasswordMutation,
  useConfirmMfaEnrollmentMutation,
  useDisableMfaMutation,
  useMfaStatusQuery,
  useSecurityProfileQuery,
  useStartMfaEnrollmentMutation,
  useUpdateProfileMutation,
} from './query';
import type { TwoStepMethod } from './types';

function errorText(error: unknown, fallback: string) {
  return error && typeof error === 'object' && 'message' in error
    ? String(error.message)
    : fallback;
}

function Security() {
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [method, setMethod] = useState<TwoStepMethod>('totp');
  const [otpCode, setOtpCode] = useState('');
  const [enrollment, setEnrollment] = useState<{
    method: TwoStepMethod;
    secret?: string;
    otpauth_uri?: string;
    message?: string;
  } | null>(null);
  const [formError, setFormError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const profileQuery = useSecurityProfileQuery();
  const mfaQuery = useMfaStatusQuery();
  const updateProfile = useAuthStore((state) => state.setUser);
  const updateProfileMutation = useUpdateProfileMutation();
  const changePasswordMutation = useChangePasswordMutation();
  const startMfa = useStartMfaEnrollmentMutation();
  const confirmMfa = useConfirmMfaEnrollmentMutation();
  const disableMfa = useDisableMfaMutation();
  const logoutMutation = useLogoutMutation();

  useEffect(() => {
    if (!profileQuery.data) return;
    setFullName(profileQuery.data.full_name ?? '');
    setEmail(profileQuery.data.email);
  }, [profileQuery.data]);

  const saveProfile = async (event: React.FormEvent) => {
    event.preventDefault();
    const validation = securityProfileFormSchema.safeParse({ fullName, email });
    if (!validation.success) {
      setFormError(validation.error.issues[0]?.message ?? 'Check your profile details.');
      return;
    }
    const profile = profileQuery.data;
    if (!profile) return;
    setFormError('');
    setSuccessMessage('');
    try {
      const updatedProfile = await updateProfileMutation.mutateAsync({
        userId: profile.id,
        fullName: validation.data.fullName,
        email: validation.data.email,
      });
      updateProfile({
        ...updatedProfile,
        name: updatedProfile.full_name || updatedProfile.username,
        role: updatedProfile.user_role,
        user_role: updatedProfile.user_role,
      });
      setSuccessMessage('Profile saved.');
    } catch (error) {
      setFormError(errorText(error, 'Could not save your profile.'));
    }
  };

  const handleChangePassword = async (event: React.FormEvent) => {
    event.preventDefault();
    const validation = changePasswordSchema.safeParse({ oldPassword: currentPassword, newPassword });
    if (!validation.success) {
      setFormError(validation.error.issues[0]?.message ?? 'Check the password requirements.');
      return;
    }
    setFormError('');
    setSuccessMessage('');
    try {
      await changePasswordMutation.mutateAsync(validation.data);
      setCurrentPassword('');
      setNewPassword('');
      setSuccessMessage('Password updated.');
    } catch (error) {
      setFormError(errorText(error, 'Could not update password.'));
    }
  };

  const handleStartMfa = async () => {
    setFormError('');
    setSuccessMessage('');
    try {
      setEnrollment(await startMfa.mutateAsync(method));
      setOtpCode('');
    } catch (error) {
      setFormError(errorText(error, 'Could not start two-step sign-in setup.'));
    }
  };

  const handleConfirmMfa = async () => {
    if (!enrollment) return;
    setFormError('');
    setSuccessMessage('');
    try {
      await confirmMfa.mutateAsync({ method: enrollment.method, code: otpCode.trim() });
      setEnrollment(null);
      setOtpCode('');
      setSuccessMessage('Two-step sign-in enabled.');
    } catch (error) {
      setFormError(errorText(error, 'Could not verify the code.'));
    }
  };

  const handleDisableMfa = async () => {
    setFormError('');
    setSuccessMessage('');
    try {
      await disableMfa.mutateAsync({
        password: currentPassword,
        ...(otpCode.trim() ? { code: otpCode.trim() } : {}),
      });
      setCurrentPassword('');
      setOtpCode('');
      setSuccessMessage('Two-step sign-in disabled.');
    } catch (error) {
      setFormError(errorText(error, 'Could not disable two-step sign-in.'));
    }
  };

  return (
    <AppShell variant="app" mobileTitle="Security">
      <div className="space-y-5 max-w-6xl">
        <h1 className="text-2xl font-bold text-base-content">Security</h1>
        {profileQuery.isError && (
          <p role="alert" className="alert alert-error text-sm">{errorText(profileQuery.error, 'Could not load profile.')}</p>
        )}
        {mfaQuery.isError && (
          <p role="alert" className="alert alert-error text-sm">{errorText(mfaQuery.error, 'Could not load MFA status.')}</p>
        )}
        {formError && <p role="alert" className="alert alert-error text-sm">{formError}</p>}
        {successMessage && <p role="status" className="alert alert-success text-sm">{successMessage}</p>}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <form onSubmit={saveProfile} className="card bg-base-100 border border-base-300 rounded-2xl p-5 space-y-4">
            <h2 className="text-base font-bold text-base-content">Profile</h2>
            <label className="form-control block">
              <span className="label-text text-xs font-medium">Full name</span>
              <input
                type="text"
                value={fullName}
                onChange={(event) => setFullName(event.target.value)}
                className="input input-bordered mt-1 w-full rounded-xl border-base-300 bg-base-200"
              />
            </label>
            <label className="form-control block">
              <span className="label-text text-xs font-medium">Email</span>
              <input
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                className="input input-bordered mt-1 w-full rounded-xl border-base-300 bg-base-200"
              />
            </label>
            <button type="submit" disabled={profileQuery.isLoading || updateProfileMutation.isPending} className="btn btn-primary w-full rounded-xl font-semibold">
              Save
            </button>
          </form>

          <form onSubmit={handleChangePassword} className="card bg-base-100 border border-base-300 rounded-2xl p-5 space-y-4">
            <h2 className="text-base font-bold text-base-content">Change password</h2>
            <label className="form-control block">
              <span className="label-text text-xs font-medium">Current password</span>
              <input
                type="password"
                autoComplete="current-password"
                value={currentPassword}
                onChange={(event) => setCurrentPassword(event.target.value)}
                className="input input-bordered mt-1 w-full rounded-xl border-base-300 bg-base-200"
              />
            </label>
            <label className="form-control block">
              <span className="label-text text-xs font-medium">New password</span>
              <input
                type="password"
                autoComplete="new-password"
                value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)}
                className="input input-bordered mt-1 w-full rounded-xl border-base-300 bg-base-200"
              />
              <span className="mt-1 text-xs text-base-content/60">8+ characters with uppercase, lowercase, digit and special character.</span>
            </label>
            <button type="submit" disabled={changePasswordMutation.isPending} className="btn btn-primary w-full rounded-xl font-semibold">
              Update password
            </button>
          </form>

          <section className="card bg-base-100 border border-base-300 rounded-2xl p-5 space-y-4">
            <h2 className="text-base font-bold text-base-content">Two-step sign-in</h2>
            <p className="text-sm text-base-content/70">
              {mfaQuery.data?.mfa_enabled
                ? `Enabled${mfaQuery.data.mfa_method ? ` with ${mfaQuery.data.mfa_method}` : ''}.`
                : 'Not enabled.'}
            </p>
            {!mfaQuery.data?.mfa_enabled && (
              <>
                <div className="grid grid-cols-2 rounded-xl border border-base-300 bg-base-100 p-0.5">
                  {(['totp', 'email'] as const).map((value) => (
                    <button
                      key={value}
                      type="button"
                      onClick={() => setMethod(value)}
                      className={`btn btn-sm rounded-lg border-0 font-semibold ${
                        method === value ? 'btn-primary text-primary-content' : 'bg-transparent text-base-content'
                      }`}
                    >
                      {value === 'totp' ? 'Authenticator app' : 'Email'}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  disabled={startMfa.isPending}
                  onClick={() => void handleStartMfa()}
                  className="btn btn-primary w-full rounded-xl font-semibold"
                >
                  {startMfa.isPending ? 'Starting…' : `Set up ${method === 'totp' ? 'authenticator' : 'email'} MFA`}
                </button>
                {enrollment && (
                  <div className="rounded-xl border border-base-300 bg-base-200 p-3 text-sm">
                    <p>{enrollment.message || 'Scan the URI or enter the secret in your authenticator app.'}</p>
                    {enrollment.secret && <p className="mt-2 break-all font-mono">Secret: {enrollment.secret}</p>}
                    {enrollment.otpauth_uri && <p className="mt-2 break-all font-mono text-xs">{enrollment.otpauth_uri}</p>}
                  </div>
                )}
              </>
            )}
            {(enrollment || mfaQuery.data?.mfa_enabled) && (
              <>
                {mfaQuery.data?.mfa_enabled && (
                  <label className="form-control block">
                    <span className="label-text text-xs font-medium">Password to turn off MFA</span>
                    <input
                      type="password"
                      autoComplete="current-password"
                      value={currentPassword}
                      onChange={(event) => setCurrentPassword(event.target.value)}
                      className="input input-bordered mt-1 w-full rounded-xl border-base-300 bg-base-200"
                    />
                  </label>
                )}
                <div className="flex gap-2">
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    placeholder="6-digit code"
                    value={otpCode}
                    onChange={(event) => setOtpCode(event.target.value)}
                    className="input input-bordered w-full rounded-xl border-base-300 bg-base-200 font-mono"
                  />
                  {enrollment && (
                    <button type="button" disabled={confirmMfa.isPending} onClick={() => void handleConfirmMfa()} className="btn btn-primary rounded-xl px-5">
                      Confirm
                    </button>
                  )}
                  {mfaQuery.data?.mfa_enabled && (
                    <button type="button" disabled={disableMfa.isPending} onClick={() => void handleDisableMfa()} className="btn btn-primary rounded-xl px-5">
                      Turn off
                    </button>
                  )}
                </div>
              </>
            )}
          </section>

          <div className="card bg-base-100 border border-base-300 rounded-2xl p-5 space-y-4">
            <div>
              <h2 className="text-base font-bold text-base-content">Sessions</h2>
              <p className="text-xs text-base-content/60 pt-1">Log out of every device at once.</p>
            </div>
            <button
              type="button"
              disabled={logoutMutation.isPending}
              onClick={() => logoutMutation.mutate({ logoutEverywhere: true })}
              className="btn w-full justify-start bg-base-100 border-base-300 hover:bg-base-200 rounded-xl font-semibold"
            >
              {logoutMutation.isPending ? 'Logging out…' : 'Log out everywhere'}
            </button>
          </div>
        </div>
      </div>
    </AppShell>
  );
}

export default Security;
