import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { DataGridTable, type DataGridColumn } from '../../components/DataGridTable';
import { AppShell } from '../../components/MaestraiBrand';
import { PermissionsModal } from '../../components/PermissionsModal';
import { usePermissions } from '../../store/authStore';
import {
  usePermissionCatalogQuery,
  useSaveUserPermissionsMutation,
  useUserPermissionsQuery,
} from '../AdminUsers/query';
import { useAssignedAccountsQuery } from './query';
import type { AssignedAccountRow } from './types';

function Delegate() {
  const navigate = useNavigate();
  const [permAccount, setPermAccount] = useState<AssignedAccountRow | null>(null);
  const { referredAccountIds, hasPermission } = usePermissions();
  const canViewPermissions =
    hasPermission('admin.permissions.view') || hasPermission('refer.other_account.update');
  const canManagePermissions =
    hasPermission('admin.permissions.manage') || hasPermission('refer.other_account.update');
  const accountsQuery = useAssignedAccountsQuery(referredAccountIds);
  const permissionsQuery = useUserPermissionsQuery(permAccount?.userId);
  const catalogQuery = usePermissionCatalogQuery(Boolean(permAccount));
  const savePermissions = useSaveUserPermissionsMutation();
  const accounts = useMemo(() => accountsQuery.data ?? [], [accountsQuery.data]);
  const availablePermissions = catalogQuery.data?.permissions.map((permission) => permission.value) ?? [];

  const columns: DataGridColumn<AssignedAccountRow>[] = [
    {
      key: 'username',
      label: 'User',
      render: (_, row) => (
        <div className="space-y-0.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-semibold text-base-content">{row.username}</span>
            <span className="badge badge-xs bg-warning-content text-warning border-0 font-semibold py-2 px-2">{row.assignedBadge}</span>
          </div>
          <div className="text-xs text-base-content/60">ID: {row.id}</div>
        </div>
      ),
    },
    { key: 'email', label: 'Email', render: (v) => <span className="font-semibold">{v}</span> },
    {
      key: 'status',
      label: 'Status',
      render: (v) => (
        <span className="badge badge-sm bg-success-content text-success border-0 font-semibold uppercase px-2.5">
          {v}
        </span>
      ),
    },
  ];

  return (
    <AppShell variant="delegate" mobileTitle="My assigned accounts">
      <div className="space-y-4">
        <h1 className="text-2xl font-bold text-base-content">My assigned accounts</h1>

        <div className="rounded-xl bg-secondary border border-primary/20 px-4 py-2.5 text-xs font-semibold text-base-content">
          You can change non-admin permissions for these accounts. Viewing history needs
          admin.history.view.
        </div>

        {accountsQuery.isLoading && <p role="status" className="text-sm text-base-content/60">Loading assigned accounts…</p>}
        {accountsQuery.isError && (
          <p role="alert" className="alert alert-error text-sm">
            {accountsQuery.error instanceof Error ? accountsQuery.error.message : 'Could not load assigned accounts.'}
          </p>
        )}
        <DataGridTable
          columns={columns}
          data={accounts}
          rowKey="id"
          defaultSortKey="username"
          searchPlaceholder="Search accounts"
          actions={[
            ...(canViewPermissions
              ? [{ label: 'Permissions', onClick: (row: AssignedAccountRow) => setPermAccount(row) }]
              : []),
            ...(hasPermission('admin.history.view')
              ? [{ label: 'History', onClick: () => navigate('/memory?scope=assigned') }]
              : []),
          ]}
        />
        {!accountsQuery.isLoading && !accountsQuery.isError && accounts.length === 0 && (
          <p className="text-sm text-base-content/60">No assigned accounts.</p>
        )}
      </div>

      <PermissionsModal
        open={Boolean(permAccount)}
        username={permAccount?.username || ''}
        initialPermissions={permissionsQuery.data?.permissions ?? {}}
        isLoading={permissionsQuery.isLoading || catalogQuery.isLoading}
        isSaving={savePermissions.isPending}
        availablePermissions={availablePermissions}
        allowAdminSection={false}
        allowDelegation={false}
        readOnly={!canManagePermissions}
        onSave={async (permissions) => {
          if (!permAccount) return;
          const permissionMap = Object.fromEntries(
            availablePermissions.map((permission) => [permission, Boolean(permissions[permission])]),
          );
          await savePermissions.mutateAsync({
            user_id: permAccount.userId,
            permissions: permissionMap,
          });
        }}
        onClose={() => setPermAccount(null)}
      />
    </AppShell>
  );
}

export default Delegate;
