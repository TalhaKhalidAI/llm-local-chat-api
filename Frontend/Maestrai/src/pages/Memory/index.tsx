import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { DataGridTable, type DataGridColumn } from '../../components/DataGridTable';
import { AppShell } from '../../components/MaestraiBrand';
import { SAMPLE_MEMORY_ROWS } from './query';
import type { MemoryCollection, MemoryEntryRow, MemoryScope } from './types';

const COLLECTION_TABS: { key: MemoryCollection; label: string }[] = [
  { key: 'chat_history', label: 'Chat history' },
  { key: 'web_cache', label: 'Web cache' },
  { key: 'image_index', label: 'Image index' },
  { key: 'docs_rag', label: 'Documents' },
];

const SCOPE_TABS: { key: MemoryScope; label: string }[] = [
  { key: 'mine', label: 'Mine' },
  { key: 'assigned', label: 'Assigned' },
  { key: 'everyone', label: 'Everyone' },
];

function Memory() {
  const [searchParams] = useSearchParams();
  const initialScope = (searchParams.get('scope') as MemoryScope) || 'mine';
  const [collection, setCollection] = useState<MemoryCollection>('chat_history');
  const [scope, setScope] = useState<MemoryScope>(initialScope);
  const [meaningQuery, setMeaningQuery] = useState('');
  const [rows, setRows] = useState<MemoryEntryRow[]>(SAMPLE_MEMORY_ROWS);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deleteCollection, setDeleteCollection] = useState<MemoryCollection>('chat_history');
  const [deleteUser, setDeleteUser] = useState('current');
  const [alsoDeleteConversations, setAlsoDeleteConversations] = useState(false);
  const [deletePermanently, setDeletePermanently] = useState(false);
  const [deleteConfirmation, setDeleteConfirmation] = useState('');

  const openDeleteDialog = () => {
    setDeleteCollection(collection);
    setDeleteUser(scope === 'everyone' ? 'everyone' : 'current');
    setAlsoDeleteConversations(false);
    setDeletePermanently(false);
    setDeleteConfirmation('');
    setDeleteDialogOpen(true);
  };

  const closeDeleteDialog = () => setDeleteDialogOpen(false);

  const handleDeleteCollection = () => {
    setRows((currentRows) =>
      currentRows.filter((row) => row.collection !== deleteCollection)
    );
    closeDeleteDialog();
  };

  const columns: DataGridColumn<MemoryEntryRow>[] = [
    { key: 'text', label: 'Text', render: (v) => <span className="font-semibold">{v}</span> },
    { key: 'source', label: 'Source', render: (v) => <span className="font-semibold">{v}</span> },
    { key: 'added', label: 'Added', render: (v) => <span className="font-semibold">{v}</span> },
    { key: 'session', label: 'Session', hideOnMobile: true },
  ];

  return (
    <AppShell variant="app" mobileTitle="Memory">
      <div className="space-y-5">
        <div className="space-y-3">
          <h1 className="text-2xl font-bold text-base-content">Memory</h1>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex flex-wrap rounded-xl border border-base-300 bg-base-100 p-0.5">
              {COLLECTION_TABS.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setCollection(t.key)}
                  className={`btn btn-sm rounded-lg border-0 font-semibold px-4 ${
                    collection === t.key
                      ? 'btn-primary text-primary-content'
                      : 'bg-transparent text-base-content'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="inline-flex rounded-xl border border-base-300 bg-base-100 p-0.5">
              {SCOPE_TABS.map((s) => (
                <button
                  key={s.key}
                  type="button"
                  onClick={() => setScope(s.key)}
                  className={`btn btn-sm rounded-lg border-0 font-semibold px-4 ${
                    scope === s.key
                      ? 'btn-primary text-primary-content'
                      : 'bg-transparent text-base-content'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={openDeleteDialog}
              className="btn btn-sm rounded-xl border border-error/40 bg-base-100 font-semibold text-error hover:bg-error/10"
            >
              Delete whole collection
            </button>
          </div>

          <div className="flex gap-2">
            <input
              type="text"
              placeholder="Search by meaning"
              value={meaningQuery}
              onChange={(e) => setMeaningQuery(e.target.value)}
              className="input input-bordered bg-base-100 border-base-300 rounded-xl flex-1 text-sm"
            />
            <button type="button" className="btn btn-primary rounded-xl px-6 font-semibold">
              Search
            </button>
          </div>
        </div>

        <DataGridTable
          columns={columns}
          data={rows}
          rowKey="id"
          defaultSortKey="text"
          defaultSortDirection="desc"
          defaultGroupBy={['session']}
          showSearch={false}
          actions={[
            {
              label: 'Delete',
              onClick: (row) => setRows((prev) => prev.filter((r) => r.id !== row.id)),
            },
          ]}
        />
      </div>

      {deleteDialogOpen && (
        <dialog open className="modal modal-open">
          <div className="modal-box max-w-lg rounded-2xl border border-base-300 bg-base-100 p-5 sm:p-6">
            <h2 className="text-lg font-bold text-base-content">Delete history</h2>
            <p className="mt-2 text-sm text-base-content/70">
              Only an administrator can delete everyone&apos;s memory. This removes stored memory,
              not just the list.
            </p>

            <div className="mt-5 space-y-4">
              <label className="form-control block">
                <span className="label-text text-xs font-medium">Collection</span>
                <select
                  value={deleteCollection}
                  onChange={(event) => setDeleteCollection(event.target.value as MemoryCollection)}
                  className="select select-bordered mt-1 w-full rounded-xl border-base-300 bg-base-100"
                >
                  {COLLECTION_TABS.map((item) => (
                    <option key={item.key} value={item.key}>{item.label}</option>
                  ))}
                </select>
              </label>

              <label className="form-control block">
                <span className="label-text text-xs font-medium">User</span>
                <select
                  value={deleteUser}
                  onChange={(event) => setDeleteUser(event.target.value)}
                  className="select select-bordered mt-1 w-full rounded-xl border-base-300 bg-base-100"
                >
                  <option value="current">Current user</option>
                  <option value="everyone">Everyone (administrator only)</option>
                </select>
              </label>

              <label className="flex cursor-pointer items-start gap-3 text-sm text-base-content">
                <input
                  type="checkbox"
                  checked={alsoDeleteConversations}
                  onChange={(event) => setAlsoDeleteConversations(event.target.checked)}
                  className="checkbox checkbox-sm checkbox-primary mt-0.5"
                />
                Also delete the conversation records
              </label>

              <label className="flex cursor-pointer items-start gap-3 text-sm text-error">
                <input
                  type="checkbox"
                  checked={deletePermanently}
                  onChange={(event) => setDeletePermanently(event.target.checked)}
                  className="checkbox checkbox-sm checkbox-error mt-0.5"
                />
                Delete permanently (cannot be restored)
              </label>

              <label className="form-control block">
                <span className="label-text text-xs font-medium">Type DELETE to confirm</span>
                <input
                  type="text"
                  value={deleteConfirmation}
                  onChange={(event) => setDeleteConfirmation(event.target.value)}
                  placeholder="DELETE"
                  className="input input-bordered mt-1 w-full rounded-xl border-base-300 bg-base-100"
                />
              </label>
            </div>

            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                onClick={closeDeleteDialog}
                className="btn btn-sm rounded-xl border-base-300 bg-base-100"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!deletePermanently || deleteConfirmation !== 'DELETE'}
                onClick={handleDeleteCollection}
                className="btn btn-sm rounded-xl border-0 bg-error font-semibold text-error-content hover:bg-error/90"
              >
                Delete history
              </button>
            </div>
            <p className="mt-3 text-xs text-base-content/50">
              Conversation option selected: {alsoDeleteConversations ? 'Yes' : 'No'} | Target: {deleteUser}
            </p>
          </div>
          <form method="dialog" className="modal-backdrop">
            <button type="button" aria-label="Close delete history dialog" onClick={closeDeleteDialog}>
              close
            </button>
          </form>
        </dialog>
      )}
    </AppShell>
  );
}

export default Memory;
