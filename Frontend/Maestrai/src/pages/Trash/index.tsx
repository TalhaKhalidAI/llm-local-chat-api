import { useState } from 'react';
import { DataGridTable, type DataGridColumn } from '../../components/DataGridTable';
import { AppShell } from '../../components/MaestraiBrand';
import { SAMPLE_TRASH_ITEMS } from './query';
import type { TrashItemRow, TrashTab } from './types';

function Trash() {
  const [tab, setTab] = useState<TrashTab>('conversations');
  const [items, setItems] = useState<TrashItemRow[]>(SAMPLE_TRASH_ITEMS);

  const visibleItems = items.filter((item) => item.kind === tab);

  const columns: DataGridColumn<TrashItemRow>[] = [
    { key: 'title', label: 'Title', render: (v) => <span className="font-semibold">{v}</span> },
    { key: 'project', label: 'Project', render: (v) => <span className="font-semibold">{v}</span> },
    { key: 'deleted', label: 'Deleted', render: (v) => <span className="font-semibold">{v}</span> },
  ];

  const removeItem = (id: string) => setItems((prev) => prev.filter((x) => x.id !== id));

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

        <DataGridTable
          columns={columns}
          data={visibleItems}
          rowKey="id"
          defaultSortKey="deleted"
          defaultSortDirection="desc"
          searchPlaceholder="Search trash"
          actions={[
            { label: 'Restore', onClick: (row) => removeItem(row.id) },
            { label: 'Delete forever', onClick: (row) => removeItem(row.id) },
          ]}
        />
      </div>
    </AppShell>
  );
}

export default Trash;
