import { useState } from 'react';

interface TemporaryTokenModalProps {
  open: boolean;
  username: string;
  onCreate: (minutes: number) => Promise<{
    temp_token: string;
    expires_in_minutes: number;
  }>;
  onClose: () => void;
}

export function TemporaryTokenModal({ open, username, onCreate, onClose }: TemporaryTokenModalProps) {
  const [validMinutes, setValidMinutes] = useState('10');
  const [notice, setNotice] = useState('');
  const [token, setToken] = useState('');
  const [expiresInMinutes, setExpiresInMinutes] = useState<number | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [error, setError] = useState('');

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

          <div className="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              disabled={isCreating || Number(validMinutes) < 1 || Number(validMinutes) > 60}
              onClick={async () => {
                setError('');
                setNotice('');
                setIsCreating(true);
                try {
                  const result = await onCreate(Number(validMinutes));
                  setToken(result.temp_token);
                  setExpiresInMinutes(result.expires_in_minutes);
                  setNotice('Temporary token created.');
                } catch (createError) {
                  setError(createError instanceof Error ? createError.message : 'Could not create token.');
                } finally {
                  setIsCreating(false);
                }
              }}
              className="btn btn-sm rounded-xl bg-primary font-semibold text-primary-content"
            >
              {isCreating ? 'Creating…' : 'Create token'}
            </button>
          </div>

          {error && <p role="alert" className="text-sm text-error">{error}</p>}
          {notice && (
            <p role="status" className="rounded-xl bg-secondary p-3 text-sm text-base-content">
              {notice}
            </p>
          )}

          <div className="rounded-xl border border-base-300 bg-base-200 p-3">
            <div className="text-xs font-semibold uppercase tracking-wide text-base-content/60">Token</div>
            <p className="mt-1 break-all font-mono text-sm text-base-content">{token || 'No token created yet.'}</p>
            {expiresInMinutes !== null && (
              <p className="mt-1 text-xs text-base-content/50">Expires in {expiresInMinutes} minutes.</p>
            )}
            <button
              type="button"
              disabled={!token}
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(token);
                  setNotice('Token copied.');
                } catch (copyError) {
                  setError(copyError instanceof Error ? copyError.message : 'Could not copy token.');
                }
              }}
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
