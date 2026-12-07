import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { DataGridTable, type DataGridColumn } from '../../components/DataGridTable';
import { AppShell } from '../../components/MaestraiBrand';
import { SAMPLE_ADMIN_PROJECTS } from './query';
import type { AdminProjectRow } from './types';

function AdminProjects() {
  const navigate = useNavigate();
  const [ownerFilter, setOwnerFilter] = useState('me');
  const [tab, setTab] = useState<'active' | 'trash'>('active');
  const [rows, setRows] = useState<AdminProjectRow[]>(SAMPLE_ADMIN_PROJECTS);

  const visibleRows = rows.filter((r) => r.status === tab);

  const columns: DataGridColumn<AdminProjectRow>[] = [
    {
      key: 'name',
      label: 'Name',
      render: (_, row) => (
        <div>
          <div className="font-semibold text-base-content">{row.name}</div>
          <div className="text-xs text-base-content/60">ID: {row.id}</div>
        </div>
      ),
    },
    { key: 'chats', label: 'Chats', render: (v) => <span className="font-semibold">{v}</span> },
    { key: 'updated', label: 'Updated', render: (v) => <span className="font-semibold">{v}</span> },
    { key: 'user', label: 'User', hideOnMobile: true },
  ];

  return (
    <AppShell variant="admin" mobileTitle="Projects">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-bold text-base-content">Projects, all users</h1>

          <div className="flex items-center gap-2">
            <select
              value={ownerFilter}
              onChange={(e) => setOwnerFilter(e.target.value)}
              className="select select-sm select-bordered bg-base-100 border-base-300 rounded-xl font-medium"
            >
              <option value="me">Owner: me</option>
              <option value="all">Owner: all</option>
            </select>
            <button
              type="button"
              onClick={() =>
                setRows((p) => [
                  {
                    id: `p-${Date.now()}`,
                    user: '[username]',
                    name: 'New Admin Project',
                    chats: '0',
                    updated: 'just now',
                    status: 'active',
                  },
                  ...p,
                ])
              }
              className="btn btn-primary btn-sm rounded-xl font-semibold px-4"
            >
              New project
            </button>
          </div>
        </div>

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
            onClick={() => setTab('trash')}
            className={`btn btn-sm rounded-lg border-0 font-semibold px-5 ${
              tab === 'trash'
                ? 'btn-primary text-primary-content'
                : 'bg-transparent text-base-content'
            }`}
          >
            Trash
          </button>
        </div>

        <DataGridTable
          columns={columns}
          data={visibleRows}
          rowKey="id"
          defaultSortKey="name"
          defaultGroupBy={['user']}
          searchPlaceholder="Search projects"
          actions={[
            { label: 'Open', onClick: () => navigate('/projects') },
            { label: 'Edit', onClick: () => navigate('/projects') },
            {
              label: 'Delete',
              onClick: (row) => setRows((p) => p.filter((x) => x.id !== row.id)),
            },
          ]}
        />
      </div>
    </AppShell>
  );
}

export default AdminProjects;
