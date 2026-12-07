import { useState } from 'react';

interface TemporaryTokenModalProps {
  open: boolean;
  username: string;
  onClose: () => void;
}

export function TemporaryTokenModal({ open, username, onClose }: TemporaryTokenModalProps) {
  const [validMinutes, setValidMinutes] = useState('10');
  const [emailCode, setEmailCode] = useState('');
  const [notice, setNotice] = useState('');

  if (!open) return null;

  return (
    <dialog open className="modal modal-open">
      <div className="modal-box max-w-lg rounded-2xl border border-base-300 bg-base-100 p-5 sm:p-6">
        <h2 className="text-lg font-bold text-base-content">Temporary token</h2>
        <p className="mt-1 text-sm text-base-content/60">
          For account recovery or a password update. Administrator only.
        </p>

        <div className="mt-5 space-y-4">
          <label className="form-control block">
            <span className="label-text text-xs font-medium">User</span>
            <input
              type="text"
              value={username}
              readOnly
              className="input input-bordered mt-1 w-full rounded-xl border-base-300 bg-base-200"
            />
          </label>

          <label className="form-control block">
            <span className="label-text text-xs font-medium">Valid for (minutes)</span>
            <input
              type="number"
              min="1"
              max="60"
              value={validMinutes}
              onChange={(event) => setValidMinutes(event.target.value)}
              className="input input-bordered mt-1 w-full rounded-xl border-base-300 bg-base-100"
            />
          </label>

          <label className="form-control block">
            <span className="label-text text-xs font-medium">Code from your email</span>
            <input
              type="text"
              inputMode="numeric"
              maxLength={6}
              value={emailCode}
              onChange={(event) => setEmailCode(event.target.value)}
              className="input input-bordered mt-1 w-full rounded-xl border-base-300 bg-base-100 font-mono"
            />
          </label>

          <div className="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              onClick={() => setNotice('Email code delivery will be available after API integration.')}
              className="btn btn-sm rounded-xl border-base-300 bg-base-100"
            >
              Send code
            </button>
            <button
              type="button"
              onClick={() => setNotice('Token creation will be available after API integration.')}
              className="btn btn-sm rounded-xl bg-primary font-semibold text-primary-content"
            >
              Create token
            </button>
          </div>

          {notice && (
            <p role="status" className="rounded-xl bg-secondary p-3 text-sm text-base-content">
              {notice}
            </p>
          )}

          <div className="rounded-xl border border-base-300 bg-base-200 p-3">
            <div className="text-xs font-semibold uppercase tracking-wide text-base-content/60">Token</div>
            <p className="mt-1 font-mono text-sm text-base-content/50">[token]</p>
            <p className="mt-1 text-xs text-base-content/50">Expires [time]</p>
            <button
              type="button"
              disabled
              className="btn btn-xs mt-3 rounded-lg border-base-300 bg-base-100"
            >
              Copy token
            </button>
          </div>
        </div>

        <div className="mt-5 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="btn btn-sm rounded-xl border-base-300 bg-base-100"
          >
            Close
          </button>
        </div>
      </div>
      <form method="dialog" className="modal-backdrop">
        <button type="button" aria-label="Close temporary token dialog" onClick={onClose}>
          close
        </button>
      </form>
    </dialog>
  );
}
