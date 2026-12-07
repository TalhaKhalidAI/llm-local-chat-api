import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { DataGridTable, type DataGridColumn } from '../../components/DataGridTable';
import { AppShell } from '../../components/MaestraiBrand';
import { PermissionsModal } from '../../components/PermissionsModal';
import { SAMPLE_ASSIGNED_ACCOUNTS } from './query';
import type { AssignedAccountRow } from './types';

function Delegate() {
  const navigate = useNavigate();
  const [permAccount, setPermAccount] = useState<AssignedAccountRow | null>(null);

  const columns: DataGridColumn<AssignedAccountRow>[] = [
    {
      key: 'username',
      label: 'User',
      render: (_, row) => (
        <div className="space-y-0.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-semibold text-base-content">{row.username}</span>
            <span className="badge badge-xs bg-warning-content text-warning border-0 font-semibold py-2 px-2">
              {row.assignedBadge}
            </span>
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

        <DataGridTable
          columns={columns}
          data={SAMPLE_ASSIGNED_ACCOUNTS}
          rowKey="id"
          defaultSortKey="username"
          searchPlaceholder="Search accounts"
          actions={[
            { label: 'Permissions', onClick: (row) => setPermAccount(row) },
            { label: 'History', onClick: () => navigate('/memory?scope=assigned') },
          ]}
        />
      </div>

      <PermissionsModal
        open={Boolean(permAccount)}
        username={permAccount?.username || '[username]'}
        allowAdminSection={false}
        onClose={() => setPermAccount(null)}
      />
    </AppShell>
  );
}

export default Delegate;
