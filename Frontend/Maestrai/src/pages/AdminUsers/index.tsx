import { useState } from 'react';
import { DataGridTable, type DataGridColumn } from '../../components/DataGridTable';
import { AppShell } from '../../components/MaestraiBrand';
import { PermissionsModal } from '../../components/PermissionsModal';
import { TemporaryTokenModal } from '../../components/TemporaryTokenModal';
import { SAMPLE_ADMIN_USERS } from './query';
import type { AdminUserRow } from './types';

function AdminUsers() {
  const [tab, setTab] = useState<'active' | 'deleted'>('active');
  const [users, setUsers] = useState<AdminUserRow[]>(SAMPLE_ADMIN_USERS);
  const [permUser, setPermUser] = useState<AdminUserRow | null>(null);
  const [tokenUser, setTokenUser] = useState<AdminUserRow | null>(null);

  const visibleRows = users.filter((u) =>
    tab === 'active' ? u.status !== 'Deleted' : u.status === 'Deleted'
  );

  const updateUser = (user: AdminUserRow, status: AdminUserRow['status']) => {
    setUsers((currentUsers) =>
      currentUsers.map((current) => current.id === user.id ? { ...current, status } : current)
    );
  };

  const columns: DataGridColumn<AdminUserRow>[] = [
    {
      key: 'username',
      label: 'User',
      render: (_, row) => (
        <div className="space-y-0.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-semibold text-base-content">{row.username}</span>
            {row.assignedBadge && (
              <span className="badge badge-xs bg-warning-content text-warning border-0 font-semibold py-2 px-2">
                {row.assignedBadge}
              </span>
            )}
          </div>
          <div className="text-xs text-base-content/60">ID: {row.id}</div>
        </div>
      ),
    },
    { key: 'email', label: 'Email', hideOnMobile: true, render: (v) => <span className="font-semibold">{v}</span> },
    { key: 'role', label: 'Role', hideOnMobile: true, render: (v) => <span className="font-semibold">{v}</span> },
    {
      key: 'status',
      label: 'Status',
      render: (v: string) => (
        <span
          className={`badge badge-sm border-0 font-semibold uppercase px-2.5 ${
            v === 'Active'
              ? 'bg-success-content text-success'
              : 'bg-base-300 text-base-content/70'
          }`}
        >
          {v}
        </span>
      ),
    },
  ];

  return (
    <AppShell variant="admin" mobileTitle="Users">
      <div className="space-y-4">
        <h1 className="text-2xl font-bold text-base-content">Users</h1>

        <div className="inline-flex rounded-xl border border-base-300 bg-base-100 p-0.5">
          <button
            type="button"
            onClick={() => setTab('active')}
            className={`btn btn-sm rounded-lg border-0 font-semibold px-5 ${
              tab === 'active'
                ? 'btn-primary text-primary-content'
                : 'bg-transparent text-base-content'
            }`}
          >
            Active
          </button>
          <button
            type="button"
            onClick={() => setTab('deleted')}
            className={`btn btn-sm rounded-lg border-0 font-semibold px-5 ${
              tab === 'deleted'
                ? 'btn-primary text-primary-content'
                : 'bg-transparent text-base-content'
            }`}
          >
            Deleted
          </button>
        </div>

        <DataGridTable
          columns={columns}
          data={visibleRows}
          rowKey="id"
          defaultSortKey="username"
          defaultGroupBy={tab === 'active' ? ['status', 'role'] : []}
          searchPlaceholder="Search users"
          actions={
            tab === 'active'
              ? [
                  { label: 'Permissions', onClick: (row) => setPermUser(row) },
                  { label: 'Reset password', onClick: () => {} },
                  {
                    label: 'Toggle status',
                    onClick: (row) => updateUser(row, row.status === 'Disabled' ? 'Active' : 'Disabled'),
                    render: (row) => (
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          updateUser(row, row.status === 'Disabled' ? 'Active' : 'Disabled');
                        }}
                        className="btn btn-xs sm:btn-sm rounded-xl border border-base-300 bg-base-100 font-medium"
                      >
                        {row.status === 'Disabled' ? 'Activate' : 'Deactivate'}
                      </button>
                    ),
                  },
                  { label: 'Temporary token', onClick: (row) => setTokenUser(row) },
                  {
                    label: 'Delete',
                    variant: 'error',
                    onClick: (row) => updateUser(row, 'Deleted'),
                  },
                ]
              : [{ label: 'Restore', onClick: (row) => updateUser(row, 'Active') }]
          }
        />
      </div>

      <PermissionsModal
        open={Boolean(permUser)}
        username={permUser?.username || '[username]'}
        onClose={() => setPermUser(null)}
      />
      <TemporaryTokenModal
        open={Boolean(tokenUser)}
        username={tokenUser?.username || '[username]'}
        onClose={() => setTokenUser(null)}
      />
    </AppShell>
  );
}

export default AdminUsers;
