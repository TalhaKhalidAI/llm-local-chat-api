import { useMemo, useState } from 'react';
import { DataGridTable, type DataGridColumn } from '../../components/DataGridTable';
import { AppShell } from '../../components/MaestraiBrand';
import {
  ADMIN_PERMISSIONS,
  OWN_ACCOUNT_PERMISSIONS,
  PermissionsModal,
} from '../../components/PermissionsModal';
import { TemporaryTokenModal } from '../../components/TemporaryTokenModal';
import { usePermissions } from '../../store/authStore';
import {
  adminUserToRow,
  useAdminUsersQuery,
  useDeleteUserMutation,
  usePermissionCatalogQuery,
  useResetUserPasswordMutation,
  useRestoreUserMutation,
  useSaveUserPermissionsMutation,
  useTemporaryTokenMutation,
  useUpdateUserStatusMutation,
  useUserPermissionsQuery,
} from './query';
import { resetPasswordSchema } from './schema';
import type { AdminUserRow } from './types';

function AdminUsers() {
  const [tab, setTab] = useState<'active' | 'deleted'>('active');
  const [permUser, setPermUser] = useState<AdminUserRow | null>(null);
  const [tokenUser, setTokenUser] = useState<AdminUserRow | null>(null);
  const [resetUser, setResetUser] = useState<AdminUserRow | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const { isAdmin, hasPermission } = usePermissions();

  const usersQuery = useAdminUsersQuery(tab);
  const permissionsQuery = useUserPermissionsQuery(permUser?.userId);
  const catalogQuery = usePermissionCatalogQuery(Boolean(permUser));
  const savePermissions = useSaveUserPermissionsMutation();
  const updateStatus = useUpdateUserStatusMutation();
  const deleteUser = useDeleteUserMutation();
  const restoreUser = useRestoreUserMutation();
  const resetPassword = useResetUserPasswordMutation();
  const createTempToken = useTemporaryTokenMutation();

  const users = useMemo(
    () => (usersQuery.data?.users ?? []).map((user) => adminUserToRow(user, tab === 'deleted')),
    [usersQuery.data, tab],
  );
  const canManagePermissions =
    isAdmin || hasPermission('admin.permissions.manage') || hasPermission('refer.other_account.update');
  const canViewPermissions =
    isAdmin || hasPermission('admin.permissions.view') || hasPermission('refer.other_account.update');
  const canManageDelegation = isAdmin || hasPermission('admin.permissions.manage');
  const permissionValues = catalogQuery.data?.permissions.map((item) => item.value) ?? [
    ...OWN_ACCOUNT_PERMISSIONS,
    'refer.other_account.update',
    ...ADMIN_PERMISSIONS,
  ];

  const columns: DataGridColumn<AdminUserRow>[] = [
    {
      key: 'username',
      label: 'User',
      render: (_, row) => (
        <div className="space-y-0.5">
          <div className="font-semibold text-base-content">{row.username}</div>
          <div className="text-xs text-base-content/60">ID: {row.id}</div>
        </div>
      ),
    },
    { key: 'email', label: 'Email', hideOnMobile: true, render: (value) => <span className="font-semibold">{value}</span> },
    { key: 'role', label: 'Role', hideOnMobile: true, render: (value) => <span className="font-semibold">{value}</span> },
    {
      key: 'status',
      label: 'Status',
      render: (value: string) => (
        <span className={`badge badge-sm border-0 font-semibold uppercase px-2.5 ${
          value === 'Active' ? 'bg-success-content text-success' : 'bg-base-300 text-base-content/70'
        }`}>{value}</span>
      ),
    },
  ];

  const handleSavePermissions = async (permissions: Record<string, boolean>, assignedAccounts: string[]) => {
    if (!permUser) return;
    const completePermissions = Object.fromEntries(
      permissionValues.map((permission) => [permission, Boolean(permissions[permission])]),
    );
    await savePermissions.mutateAsync({
      user_id: permUser.userId,
      permissions: completePermissions,
      ...(canManageDelegation
        ? { referred_account_ids: assignedAccounts.map(Number).filter(Number.isInteger) }
        : {}),
    });
  };

  const handleResetPassword = async (event: React.FormEvent) => {
    event.preventDefault();
    const validation = resetPasswordSchema.safeParse(newPassword);
    if (!validation.success) {
      setPasswordError(validation.error.issues[0]?.message ?? 'Invalid password.');
      return;
    }
    if (!resetUser) return;
    setPasswordError('');
    try {
      await resetPassword.mutateAsync({ userId: resetUser.userId, password: validation.data });
      setResetUser(null);
      setNewPassword('');
    } catch (error) {
      setPasswordError(error instanceof Error ? error.message : 'Could not reset the password.');
    }
  };

  return (
    <AppShell variant="admin" mobileTitle="Users">
      <div className="space-y-4">
        <h1 className="text-2xl font-bold text-base-content">Users</h1>

        <div className="inline-flex rounded-xl border border-base-300 bg-base-100 p-0.5">
          {(['active', 'deleted'] as const).map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => setTab(value)}
              className={`btn btn-sm rounded-lg border-0 font-semibold px-5 ${
                tab === value ? 'btn-primary text-primary-content' : 'bg-transparent text-base-content'
              }`}
            >
              {value === 'active' ? 'Active' : 'Deleted'}
            </button>
          ))}
        </div>

        {usersQuery.isLoading && <p role="status" className="text-sm text-base-content/60">Loading users…</p>}
        {usersQuery.isError && (
          <p role="alert" className="alert alert-error text-sm">
            {usersQuery.error instanceof Error ? usersQuery.error.message : 'Could not load users.'}
          </p>
        )}
        <DataGridTable
          columns={columns}
          data={users}
          rowKey="id"
          defaultSortKey="username"
          defaultGroupBy={tab === 'active' ? ['status', 'role'] : []}
          searchPlaceholder="Search users"
          actions={tab === 'active'
            ? [
                ...(canViewPermissions ? [{
                  label: 'Permissions',
                  onClick: (row: AdminUserRow) => setPermUser(row),
                }] : []),
                ...(hasPermission('admin.anyuser.password.update') ? [{
                  label: 'Reset password',
                  onClick: (row: AdminUserRow) => {
                    setResetUser(row);
                    setNewPassword('');
                    setPasswordError('');
                  },
                }] : []),
                ...((hasPermission('admin.users.enable') || hasPermission('admin.users.disable')) ? [{
                  label: 'Toggle status',
                  onClick: (row: AdminUserRow) => updateStatus.mutate({
                    userId: row.userId,
                    activate: row.status === 'Disabled',
                  }),
                  render: (row: AdminUserRow) => (
                    <button
                      type="button"
                      disabled={(row.status === 'Disabled' && !hasPermission('admin.users.enable')) ||
                        (row.status !== 'Disabled' && !hasPermission('admin.users.disable')) ||
                        updateStatus.isPending}
                      onClick={(event) => {
                        event.stopPropagation();
                        updateStatus.mutate({ userId: row.userId, activate: row.status === 'Disabled' });
                      }}
                      className="btn btn-xs sm:btn-sm rounded-xl border border-base-300 bg-base-100 font-medium"
                    >
                      {row.status === 'Disabled' ? 'Activate' : 'Deactivate'}
                    </button>
                  ),
                }] : []),
                ...(isAdmin ? [{
                  label: 'Temporary token',
                  onClick: (row: AdminUserRow) => setTokenUser(row),
                }] : []),
                ...(hasPermission('admin.users.delete') ? [{
                  label: 'Delete',
                  variant: 'error' as const,
                  onClick: (row: AdminUserRow) => deleteUser.mutate({ userId: row.userId }),
                }] : []),
              ]
            : [
                ...(hasPermission('admin.users.restore') ? [{
                  label: 'Restore',
                  onClick: (row: AdminUserRow) => restoreUser.mutate(row.userId),
                }] : []),
                ...(hasPermission('admin.users.delete') ? [{
                  label: 'Delete forever',
                  variant: 'error' as const,
                  onClick: (row: AdminUserRow) => deleteUser.mutate({ userId: row.userId, hardDelete: true }),
                }] : []),
              ]}
        />
        {!usersQuery.isLoading && !usersQuery.isError && users.length === 0 && (
          <p className="text-sm text-base-content/60">No users found in this list.</p>
        )}
      </div>

      <PermissionsModal
        open={Boolean(permUser)}
        username={permUser?.username || ''}
        initialPermissions={permissionsQuery.data?.permissions ?? {}}
        initialAssignedAccounts={permissionsQuery.data?.referred_account_ids.map(String) ?? []}
        availablePermissions={permissionValues}
        allowAdminSection={isAdmin || hasPermission('admin.permissions.manage')}
        allowDelegation={canManageDelegation}
        readOnly={!canManagePermissions}
        isLoading={permissionsQuery.isLoading || catalogQuery.isLoading}
        isSaving={savePermissions.isPending}
        onSave={handleSavePermissions}
        onClose={() => setPermUser(null)}
      />
      <TemporaryTokenModal
        open={Boolean(tokenUser)}
        username={tokenUser?.username || ''}
        onCreate={(minutes) => createTempToken.mutateAsync({
          userId: tokenUser?.userId ?? 0,
          minutes,
        })}
        onClose={() => setTokenUser(null)}
      />

      {resetUser && (
        <dialog open className="modal modal-open">
          <form onSubmit={handleResetPassword} className="modal-box max-w-md rounded-2xl border border-base-300 bg-base-100 p-5">
            <h2 className="text-lg font-bold text-base-content">Reset password</h2>
            <p className="mt-1 text-sm text-base-content/60">Set a new password for {resetUser.username}.</p>
            <input
              type="password"
              autoComplete="new-password"
              value={newPassword}
              onChange={(event) => setNewPassword(event.target.value)}
              className="input input-bordered mt-4 w-full rounded-xl border-base-300 bg-base-100"
              placeholder="New password"
            />
            {passwordError && <p role="alert" className="mt-2 text-sm text-error">{passwordError}</p>}
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setResetUser(null)} className="btn btn-sm rounded-xl border-base-300 bg-base-100">Cancel</button>
              <button type="submit" disabled={resetPassword.isPending} className="btn btn-sm btn-primary rounded-xl">
                {resetPassword.isPending ? 'Updating…' : 'Update password'}
              </button>
            </div>
          </form>
        </dialog>
      )}
    </AppShell>
  );
}

export default AdminUsers;
