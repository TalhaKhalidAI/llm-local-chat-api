import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { DataGridTable, type DataGridColumn } from '../../components/DataGridTable';
import { AppShell } from '../../components/MaestraiBrand';
import { SAMPLE_ADMIN_CONVS } from './query';
import type { AdminConversationRow } from './types';

function AdminConversations() {
  const navigate = useNavigate();
  const [scopeTab, setScopeTab] = useState<'all' | 'one'>('all');
  const [selected, setSelected] = useState<AdminConversationRow>(SAMPLE_ADMIN_CONVS[0]);

  const columns: DataGridColumn<AdminConversationRow>[] = [
    { key: 'title', label: 'Title', render: (v) => <span className="font-semibold">{v}</span> },
    { key: 'project', label: 'Project', render: (v) => <span className="font-semibold">{v}</span> },
    { key: 'msgs', label: 'Msgs', render: (v) => <span className="font-semibold">{v}</span> },
    { key: 'updated', label: 'Updated', render: (v) => <span className="font-semibold">{v}</span> },
    { key: 'user', label: 'User', hideOnMobile: true },
  ];

  const previewPanel = (
    <div className="flex flex-col justify-between h-full space-y-5">
      <div className="space-y-3">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-base-content/60">
          Preview
        </div>
        <div className="card bg-base-100 border border-base-300 rounded-xl p-3 text-sm font-semibold text-base-content">
          {selected.previewPrompt}
        </div>
        <div className="card bg-base-100 border border-base-300 rounded-xl p-3 space-y-1">
          <div className="text-sm font-semibold text-base-content">{selected.previewReply}</div>
          <div className="text-xs text-base-content/60">{selected.previewSteps}</div>
        </div>
      </div>

      <div className="space-y-2.5 pt-4">
        <button
          type="button"
          onClick={() => navigate('/chat')}
          className="btn btn-primary w-full rounded-xl font-semibold"
        >
          Open in chat
        </button>
        <button
          type="button"
          className="btn w-full bg-base-100 border-base-300 hover:bg-base-200 rounded-xl font-semibold"
        >
          Restore
        </button>
        <button
          type="button"
          className="btn w-full bg-base-100 border-primary/40 text-primary hover:bg-secondary rounded-xl font-semibold"
        >
          Delete
        </button>
      </div>
    </div>
  );

  return (
    <AppShell variant="admin" mobileTitle="Conversations" rightPanel={previewPanel}>
      <div className="space-y-4">
        <h1 className="text-2xl font-bold text-base-content">Conversations</h1>

        <div className="inline-flex rounded-xl border border-base-300 bg-base-100 p-0.5">
          <button
            type="button"
            onClick={() => setScopeTab('all')}
            className={`btn btn-sm rounded-lg border-0 font-semibold px-4 ${
              scopeTab === 'all'
                ? 'btn-primary text-primary-content'
                : 'bg-transparent text-base-content'
            }`}
          >
            All users
          </button>
          <button
            type="button"
            onClick={() => setScopeTab('one')}
            className={`btn btn-sm rounded-lg border-0 font-semibold px-4 ${
              scopeTab === 'one'
                ? 'btn-primary text-primary-content'
                : 'bg-transparent text-base-content'
            }`}
          >
            One user
          </button>
        </div>

        <DataGridTable
          columns={columns}
          data={SAMPLE_ADMIN_CONVS}
          rowKey="id"
          defaultSortKey="updated"
          defaultSortDirection="desc"
          defaultGroupBy={['user']}
          searchPlaceholder="Search titles"
          onRowClick={(row) => setSelected(row)}
        />
      </div>
    </AppShell>
  );
}

export default AdminConversations;
