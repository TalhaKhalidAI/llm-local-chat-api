import { useState } from 'react';

export const OWN_ACCOUNT_PERMISSIONS = [
  'user.view.self',
  'user.update.self',
  'user.update.email',
  'user.update.password',
  'user.delete.self',
  'user.history.view',
  'user.history.delete',
] as const;

export const ADMIN_PERMISSIONS = [
  'admin.users.promote',
  'admin.users.view',
  'admin.users.update',
  'admin.users.enable',
  'admin.users.disable',
  'admin.users.delete',
  'admin.users.restore',
  'admin.anyuser.password.update',
  'admin.permissions.view',
  'admin.permissions.manage',
  'admin.system.kill_switch',
  'admin.models.view',
  'admin.models.load',
] as const;

interface PermissionsModalProps {
  open: boolean;
  username: string;
  initialPermissions?: Record<string, boolean>;
  initialAssignedAccounts?: string[];
  allowAdminSection?: boolean;
  onClose: () => void;
  onSave?: (permissions: Record<string, boolean>, assignedAccounts: string[]) => void;
}

/**
 * Shared Permissions Modal matching both desktop (2-column) and mobile (accordion) PDF specs.
 */
export function PermissionsModal({
  open,
  username,
  initialPermissions = {
    'user.view.self': true,
    'user.update.self': true,
    'admin.users.promote': true,
  },
  initialAssignedAccounts = ['User 3', 'User 4'],
  allowAdminSection = true,
  onClose,
  onSave,
}: PermissionsModalProps) {
  const [perms, setPerms] = useState<Record<string, boolean>>(initialPermissions);
  const [assignedAccounts, setAssignedAccounts] = useState<string[]>(initialAssignedAccounts);
  const [newAccount, setNewAccount] = useState('');

  if (!open) return null;

  const togglePerm = (key: string) => {
    setPerms((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleAddAccount = () => {
    const val = newAccount.trim();
    if (val && !assignedAccounts.includes(val)) {
      setAssignedAccounts((prev) => [...prev, val]);
      setNewAccount('');
    }
  };

  const handleRemoveAll = () => {
    setPerms({});
    setAssignedAccounts([]);
  };

  const ownList = (
    <div className="space-y-2.5">
      {OWN_ACCOUNT_PERMISSIONS.map((perm) => (
        <label key={perm} className="flex items-center gap-3 cursor-pointer text-sm">
          <input
            type="checkbox"
            className="checkbox checkbox-sm checkbox-info rounded"
            checked={Boolean(perms[perm])}
            onChange={() => togglePerm(perm)}
          />
          <span className="text-base-content">{perm}</span>
        </label>
      ))}
    </div>
  );

  const delegationBlock = (
    <div className="space-y-3">
      <label className="flex items-center gap-3 cursor-pointer text-sm">
        <input
          type="checkbox"
          className="checkbox checkbox-sm checkbox-info rounded"
          checked={Boolean(perms['refer.other_account.update'])}
          onChange={() => togglePerm('refer.other_account.update')}
        />
        <span>refer.other_account.update</span>
      </label>

      <div className="space-y-1.5">
        <div className="text-xs text-base-content/60">Assigned accounts</div>
        <div className="flex flex-wrap gap-1.5">
          {assignedAccounts.map((acc) => (
            <span
              key={acc}
              className="badge badge-sm bg-secondary text-primary border-0 font-medium gap-1 px-2.5 py-2.5"
            >
              {acc}
              <button
                type="button"
                className="hover:opacity-70"
                onClick={() => setAssignedAccounts((prev) => prev.filter((a) => a !== acc))}
              >
                ×
              </button>
            </span>
          ))}
        </div>
      </div>

      <div className="flex gap-2">
        <input
          type="text"
          value={newAccount}
          onChange={(e) => setNewAccount(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              handleAddAccount();
            }
          }}
          placeholder="Add account"
          className="input input-sm input-bordered bg-base-100 border-base-300 rounded-xl w-full"
        />
        {newAccount.trim() && (
          <button
            type="button"
            onClick={handleAddAccount}
            className="btn btn-sm bg-secondary text-primary border-0 rounded-xl"
          >
            Add
          </button>
        )}
      </div>
    </div>
  );

  const adminList = (
    <div className="space-y-2.5">
      {ADMIN_PERMISSIONS.map((perm) => (
        <label key={perm} className="flex items-center gap-3 cursor-pointer text-sm">
          <input
            type="checkbox"
            className="checkbox checkbox-sm checkbox-info rounded"
            checked={Boolean(perms[perm])}
            onChange={() => togglePerm(perm)}
          />
          <span className="text-base-content">{perm}</span>
        </label>
      ))}
    </div>
  );

  return (
    <dialog className="modal modal-open">
      <div className="modal-box w-11/12 max-w-4xl bg-base-100 border border-base-300 rounded-2xl p-5 sm:p-6">
        <div className="flex items-start justify-between gap-4 pb-4 border-b border-base-300/70">
          <div>
            <h3 className="font-bold text-lg text-base-content">Permissions</h3>
            <p className="text-xs text-base-content/60">{username}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="btn btn-sm bg-base-100 border-base-300 rounded-xl"
          >
            Close
          </button>
        </div>

        {/* Desktop 2-column grid (Page 10) */}
        <div className="hidden md:grid grid-cols-2 gap-4 py-4 max-h-[65vh] overflow-y-auto">
          <div className="space-y-4">
            <div className="card bg-base-100 border border-base-300 p-4 space-y-3">
              <div className="text-xs font-semibold uppercase tracking-wider text-base-content/60">
                Own account
              </div>
              {ownList}
            </div>

            <div className="card bg-base-100 border border-base-300 p-4 space-y-3">
              <div className="text-xs font-semibold uppercase tracking-wider text-base-content/60">
                Delegation
              </div>
              {delegationBlock}
            </div>
          </div>

          {allowAdminSection && (
            <div className="space-y-4">
              <div className="rounded-xl border border-warning/40 bg-warning/15 text-warning p-3 text-xs leading-relaxed">
                Admin permissions need <span className="font-semibold">admin.users.promote</span> switched
                on as well. Promote alone grants nothing.
              </div>
              <div className="card bg-base-100 border border-base-300 p-4 space-y-3">
                <div className="text-xs font-semibold uppercase tracking-wider text-base-content/60">
                  Admin (needs promote)
                </div>
                {adminList}
              </div>
            </div>
          )}
        </div>

        {/* Mobile stacked accordions (Page 12) */}
        <div className="md:hidden space-y-3 py-4 max-h-[65vh] overflow-y-auto">
          {allowAdminSection && (
            <div className="rounded-xl border border-warning/40 bg-warning/15 text-warning p-3 text-xs font-medium">
              Admin permissions need admin.users.promote switched on as well. Promote alone grants nothing.
            </div>
          )}
          <div className="card bg-base-100 border border-base-300 p-4 space-y-3">
            <div className="text-xs font-semibold uppercase tracking-wider text-base-content/60">
              Own account
            </div>
            {ownList}
          </div>
          <div className="collapse collapse-arrow bg-base-100 border border-base-300 rounded-xl">
            <input type="checkbox" />
            <div className="collapse-title font-semibold text-sm">Delegation</div>
            <div className="collapse-content">{delegationBlock}</div>
          </div>
          {allowAdminSection && (
            <div className="collapse collapse-arrow bg-base-100 border border-base-300 rounded-xl">
              <input type="checkbox" />
              <div className="collapse-title font-semibold text-sm">Admin permissions</div>
              <div className="collapse-content">{adminList}</div>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-4 border-t border-base-300/70">
          <button
            type="button"
            onClick={handleRemoveAll}
            className="btn btn-sm bg-base-100 border-primary/40 text-primary hover:bg-secondary rounded-xl font-medium"
          >
            Remove all
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="btn btn-sm bg-base-100 border-base-300 rounded-xl font-medium"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                onSave?.(perms, assignedAccounts);
                onClose();
              }}
              className="btn btn-sm btn-primary rounded-xl font-medium"
            >
              Save permissions
            </button>
          </div>
        </div>
      </div>
      <div className="modal-backdrop" onClick={onClose} />
    </dialog>
  );
}
