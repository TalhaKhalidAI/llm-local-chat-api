import { useState } from 'react';
import { AppShell } from '../../components/MaestraiBrand';
import type { TwoStepMethod } from './types';

function Security() {
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [method, setMethod] = useState<TwoStepMethod>('totp');
  const [otpCode, setOtpCode] = useState('');

  return (
    <AppShell variant="app" mobileTitle="Security">
      <div className="space-y-5 max-w-6xl">
        <h1 className="text-2xl font-bold text-base-content">Security</h1>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Profile */}
          <div className="card bg-base-100 border border-base-300 rounded-2xl p-5 space-y-4">
            <h2 className="text-base font-bold text-base-content">Profile</h2>

            <label className="form-control block">
              <div className="label pt-0 pb-1">
                <span className="label-text text-xs font-medium">Full name</span>
              </div>
              <input
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="input input-bordered bg-base-200 border-base-300 rounded-xl w-full"
              />
            </label>

            <label className="form-control block">
              <div className="label pt-0 pb-1">
                <span className="label-text text-xs font-medium">Email</span>
              </div>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="input input-bordered bg-base-200 border-base-300 rounded-xl w-full"
              />
            </label>

            <button type="button" className="btn btn-primary w-full rounded-xl font-semibold">
              Save
            </button>
          </div>

          {/* Change Password */}
          <div className="card bg-base-100 border border-base-300 rounded-2xl p-5 space-y-4">
            <h2 className="text-base font-bold text-base-content">Change password</h2>

            <label className="form-control block">
              <div className="label pt-0 pb-1">
                <span className="label-text text-xs font-medium">Current password</span>
              </div>
              <input
                type="password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="input input-bordered bg-base-200 border-base-300 rounded-xl w-full"
              />
            </label>

            <label className="form-control block">
              <div className="label pt-0 pb-1">
                <span className="label-text text-xs font-medium">New password (8+ characters)</span>
              </div>
              <input
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="input input-bordered bg-base-200 border-base-300 rounded-xl w-full"
              />
            </label>

            <button type="button" className="btn btn-primary w-full rounded-xl font-semibold">
              Update password
            </button>
          </div>

          {/* Two-step sign-in */}
          <div className="card bg-base-100 border border-base-300 rounded-2xl p-5 space-y-4">
            <h2 className="text-base font-bold text-base-content">Two-step sign-in</h2>

            <div className="grid grid-cols-2 rounded-xl border border-base-300 bg-base-100 p-0.5">
              <button
                type="button"
                onClick={() => setMethod('totp')}
                className={`btn btn-sm rounded-lg border-0 font-semibold ${
                  method === 'totp'
                    ? 'btn-primary text-primary-content'
                    : 'bg-transparent text-base-content'
                }`}
              >
                Authenticator app
              </button>
              <button
                type="button"
                onClick={() => setMethod('email')}
                className={`btn btn-sm rounded-lg border-0 font-semibold ${
                  method === 'email'
                    ? 'btn-primary text-primary-content'
                    : 'bg-transparent text-base-content'
                }`}
              >
                Email
              </button>
            </div>

            <p className="text-xs text-base-content/70">
              {method === 'totp'
                ? 'Scan the code, then enter 6 digits to confirm.'
                : 'Enter the 6-digit verification code sent to your email.'}
            </p>

            <div className="flex gap-2">
              <input
                type="text"
                maxLength={6}
                placeholder="000000"
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value)}
                className="input input-bordered bg-base-200 border-base-300 rounded-xl w-full font-mono"
              />
              <button type="button" className="btn btn-primary rounded-xl px-5 font-semibold">
                Confirm
              </button>
            </div>

            <button
              type="button"
              className="btn w-full bg-base-100 border-primary/40 text-primary hover:bg-secondary rounded-xl font-semibold"
            >
              Turn off (needs password)
            </button>
          </div>

          {/* Sessions */}
          <div className="card bg-base-100 border border-base-300 rounded-2xl p-5 space-y-4">
            <div>
              <h2 className="text-base font-bold text-base-content">Sessions</h2>
              <p className="text-xs text-base-content/60 pt-1">Log out of every device at once.</p>
            </div>
            <button
              type="button"
              className="btn w-full justify-start bg-base-100 border-base-300 hover:bg-base-200 rounded-xl font-semibold"
            >
              Log out everywhere
            </button>
          </div>
        </div>
      </div>
    </AppShell>
  );
}

export default Security;
