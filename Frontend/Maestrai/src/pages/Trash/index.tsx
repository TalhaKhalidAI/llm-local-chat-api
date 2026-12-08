import { useState } from 'react';
import { DataGridTable, type DataGridColumn } from '../../components/DataGridTable';
import { AppShell } from '../../components/MaestraiBrand';
import { useDeleteTrashMutation, useRestoreTrashMutation, useTrashQuery } from './query';
import type { TrashItemRow, TrashTab } from './types';

function Trash() {
  const [tab, setTab] = useState<TrashTab>('conversations');
  const trashQuery = useTrashQuery();
  const restoreMutation = useRestoreTrashMutation();
  const deleteMutation = useDeleteTrashMutation();
  const visibleItems: TrashItemRow[] = [
    ...(trashQuery.data?.conversations ?? []).map((item) => ({
      id: item.id,
      title: item.title ?? 'Untitled conversation',
      project: item.project_id ?? 'Standalone',
      deleted: item.deleted_at ?? '',
      kind: 'conversations' as const,
    })),
    ...(trashQuery.data?.projects ?? []).map((item) => ({
      id: item.id,
      title: item.name ?? 'Untitled project',
      project: '—',
      deleted: item.deleted_at ?? '',
      kind: 'projects' as const,
    })),
  ].filter((item) => item.kind === tab);

  const columns: DataGridColumn<TrashItemRow>[] = [
    { key: 'title', label: 'Title', render: (v) => <span className="font-semibold">{v}</span> },
    { key: 'project', label: 'Project', render: (v) => <span className="font-semibold">{v}</span> },
    { key: 'deleted', label: 'Deleted', render: (v) => <span className="font-semibold">{v}</span> },
  ];

  return (
    <AppShell variant="app" mobileTitle="Trash">
      <div className="space-y-4">
        <h1 className="text-2xl font-bold text-base-content">Trash</h1>

        <div className="inline-flex rounded-xl border border-base-300 bg-base-100 p-0.5">
          <button
            type="button"
            onClick={() => setTab('conversations')}
            className={`btn btn-sm rounded-lg border-0 font-semibold px-4 ${
              tab === 'conversations'
                ? 'btn-primary text-primary-content'
                : 'bg-transparent text-base-content'
            }`}
          >
            Conversations
          </button>
          <button
            type="button"
            onClick={() => setTab('projects')}
            className={`btn btn-sm rounded-lg border-0 font-semibold px-4 ${
              tab === 'projects'
                ? 'btn-primary text-primary-content'
                : 'bg-transparent text-base-content'
            }`}
          >
            Projects
          </button>
        </div>

        <div className="rounded-xl bg-secondary border border-primary/20 px-4 py-2.5 text-xs font-semibold text-base-content">
          Deleted items can be restored until you delete them forever.
        </div>

        {trashQuery.isLoading && <p role="status" className="text-sm text-base-content/60">Loading trash…</p>}
        {trashQuery.isError && (
          <p role="alert" className="alert alert-error text-sm">
            {trashQuery.error instanceof Error ? trashQuery.error.message : 'Could not load trash.'}
          </p>
        )}
        <DataGridTable
          columns={columns}
          data={visibleItems}
          rowKey="id"
          defaultSortKey="deleted"
          defaultSortDirection="desc"
          searchPlaceholder="Search trash"
          actions={[
            { label: 'Restore', onClick: (row) => restoreMutation.mutate({ kind: row.kind, id: row.id }) },
            { label: 'Delete forever', onClick: (row) => deleteMutation.mutate({ kind: row.kind, id: row.id }) },
          ]}
        />
        {!trashQuery.isLoading && !trashQuery.isError && visibleItems.length === 0 && (
          <p className="text-sm text-base-content/60">This trash tab is empty.</p>
        )}
      </div>
    </AppShell>
  );
}

export default Trash;
