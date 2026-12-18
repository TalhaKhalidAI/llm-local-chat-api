import { useState } from 'react';
import { DataGridTable, type DataGridColumn } from '../../components/DataGridTable';
import { AppShell } from '../../components/MaestraiBrand';
import { adminUsageEntryToRow, useAdminUsageQuery } from './query';
import type { AdminUsageRow } from './types';

function AdminUsage() {
  const [modelFilter, setModelFilter] = useState('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const usageQuery = useAdminUsageQuery({
    model: modelFilter === 'all' ? undefined : modelFilter,
    startAt: fromDate ? new Date(`${fromDate}T00:00:00`).toISOString() : undefined,
    endAt: toDate ? new Date(`${toDate}T23:59:59.999`).toISOString() : undefined,
  });
  const rows = (usageQuery.data?.list.entries ?? []).map(adminUsageEntryToRow);

  const columns: DataGridColumn<AdminUsageRow>[] = [
    { key: 'model', label: 'Model', render: (v) => <span className="font-semibold">{v}</span> },
    { key: 'conversation', label: 'Conversation', render: (v) => <span className="font-semibold">{v}</span> },
    { key: 'prompt', label: 'Prompt', render: (v) => <span className="font-semibold">{v}</span> },
    { key: 'completion', label: 'Completion', render: (v) => <span className="font-semibold">{v}</span> },
    { key: 'total', label: 'Total', render: (v) => <span className="font-semibold">{v}</span> },
    { key: 'requestId', label: 'Request id', render: (v) => <span className="font-semibold">{v}</span> },
    { key: 'user', label: 'User', hideOnMobile: true },
  ];

  return (
    <AppShell variant="admin" mobileTitle="Usage, all users">
      <div className="space-y-5">
        <div className="space-y-3">
          <h1 className="text-2xl font-bold text-base-content">Usage, all users</h1>
          <div className="flex flex-wrap items-center gap-2.5">
            <select
              value={modelFilter}
              onChange={(e) => setModelFilter(e.target.value)}
              className="select select-sm select-bordered bg-base-100 border-base-300 rounded-xl font-medium"
            >
              <option value="all">All models</option>
              <option value="Llama-3.1-8B-Instruct">Llama-3.1-8B-Instruct</option>
              <option value="Qwen2.5-Coder-7B-Instruct">Qwen2.5-Coder-7B-Instruct</option>
            </select>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="input input-sm input-bordered bg-base-100 border-base-300 rounded-xl"
            />
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="input input-sm input-bordered bg-base-100 border-base-300 rounded-xl"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          {[
            ['Requests', usageQuery.data?.summary.total_requests],
            ['Prompt', usageQuery.data?.summary.prompt_tokens],
            ['Completion', usageQuery.data?.summary.completion_tokens],
            ['Total', usageQuery.data?.summary.total_tokens],
          ].map(([label, value]) => (
            <div key={label} className="card bg-base-100 border border-base-300 rounded-2xl p-4 space-y-1">
              <div className="text-xs text-base-content/60">{label}</div>
              <div className="text-2xl font-bold text-base-content">{value ?? '—'}</div>
            </div>
          ))}
        </div>

        {usageQuery.isLoading && <p role="status" className="text-sm text-base-content/60">Loading usage…</p>}
        {usageQuery.isError && (
          <p role="alert" className="alert alert-error text-sm">
            {usageQuery.error instanceof Error ? usageQuery.error.message : 'Could not load usage.'}
          </p>
        )}
        <DataGridTable
          columns={columns}
          data={rows}
          rowKey="id"
          defaultSortKey="total"
          defaultSortDirection="desc"
          defaultGroupBy={['user']}
          searchPlaceholder="Search entries"
        />
        {!usageQuery.isLoading && !usageQuery.isError && rows.length === 0 && (
          <p className="text-sm text-base-content/60">No usage entries match these filters.</p>
        )}
      </div>
    </AppShell>
  );
}

export default AdminUsage;
