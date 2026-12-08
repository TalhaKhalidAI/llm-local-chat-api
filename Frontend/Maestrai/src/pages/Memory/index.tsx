import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { DataGridTable, type DataGridColumn } from '../../components/DataGridTable';
import { AppShell } from '../../components/MaestraiBrand';
import { hasPermission, useAuthStore } from '../../store/authStore';
import {
  memoryEntryToRow,
  useDeleteCollectionMutation,
  useDeleteMemoryMutation,
  useMemoryQueries,
} from './query';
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
  const [submittedQuery, setSubmittedQuery] = useState('');
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deleteCollection, setDeleteCollection] = useState<MemoryCollection>('chat_history');
  const [deleteUser, setDeleteUser] = useState('current');
  const [alsoDeleteConversations, setAlsoDeleteConversations] = useState(false);
  const [deletePermanently, setDeletePermanently] = useState(false);
  const [deleteConfirmation, setDeleteConfirmation] = useState('');
  const user = useAuthStore((state) => state.user);
  const isAdmin = useAuthStore((state) => state.isAdmin);
  const referredAccountIds = useAuthStore((state) => state.referredAccountIds);
  const canViewAssignedHistory = hasPermission('admin.history.view');
  const memoryUserIds = useMemo(() => {
    if (scope === 'everyone' && isAdmin) return [null];
    if (scope === 'assigned' && canViewAssignedHistory) return referredAccountIds;
    if (scope === 'mine') return [user?.id ?? null];
    return [];
  }, [scope, isAdmin, canViewAssignedHistory, referredAccountIds, user?.id]);
  const memoryQueries = useMemoryQueries({
    collection,
    scope,
    query: submittedQuery,
    userIds: memoryUserIds,
  });
  const deleteMemory = useDeleteMemoryMutation();
  const deleteCollectionMutation = useDeleteCollectionMutation();
  const rows: MemoryEntryRow[] = memoryQueries.flatMap((result) =>
    (result.data ?? []).map((entry) => memoryEntryToRow(entry, collection))
  );
  const memoryLoading = memoryQueries.some((result) => result.isLoading);
  const memoryError = memoryQueries.find((result) => result.isError)?.error;

  const openDeleteDialog = () => {
    setDeleteCollection(collection);
    setDeleteUser('current');
    setAlsoDeleteConversations(false);
    setDeletePermanently(false);
    setDeleteConfirmation('');
    setDeleteDialogOpen(true);
  };

  const closeDeleteDialog = () => setDeleteDialogOpen(false);

  const handleDeleteCollection = () => {
    if (!isAdmin || user?.id === undefined) return;
    deleteCollectionMutation.mutate({
      collection: deleteCollection,
      userId: deleteUser === 'current' ? user.id : deleteUser,
      hardDelete: deletePermanently,
      includeSql: alsoDeleteConversations,
    }, { onSuccess: closeDeleteDialog });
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
              {COLLECTION_TABS.filter((item) => item.key !== 'web_cache' || isAdmin).map((t) => (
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
              {SCOPE_TABS.filter((s) => {
                if (s.key === 'everyone') return isAdmin;
                if (s.key === 'assigned') return canViewAssignedHistory && referredAccountIds.length > 0;
                return true;
              }).map((s) => (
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
              disabled={!isAdmin}
              className="btn btn-sm rounded-xl border border-error/40 bg-base-100 font-semibold text-error hover:bg-error/10"
            >
              Delete user collection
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
            <button type="button" onClick={() => setSubmittedQuery(meaningQuery.trim())} className="btn btn-primary rounded-xl px-6 font-semibold">
              Search
            </button>
          </div>
        </div>

        {collection === 'web_cache' && !isAdmin && (
          <p role="alert" className="alert alert-warning text-sm">The shared web cache is available to the sole administrator only.</p>
        )}
        {scope === 'assigned' && memoryUserIds.length === 0 && (
          <p className="text-sm text-base-content/60">No assigned accounts are available for history viewing.</p>
        )}
        {memoryLoading && <p role="status" className="text-sm text-base-content/60">Loading memory…</p>}
        {memoryError && (
          <p role="alert" className="alert alert-error text-sm">
            {memoryError instanceof Error ? memoryError.message : 'Could not load memory.'}
          </p>
        )}
        <DataGridTable
          columns={columns}
          data={rows}
          rowKey="id"
          defaultSortKey="text"
          defaultSortDirection="desc"
          defaultGroupBy={['session']}
          showSearch={false}
          actions={[
            ...(scope !== 'assigned' || isAdmin
              ? [{
                  label: 'Delete',
                  onClick: (row: MemoryEntryRow) => deleteMemory.mutate({
                    sessionId: row.session,
                    collection: row.collection,
                  }),
                }]
              : []),
          ]}
        />
        {!memoryLoading && !memoryError && memoryUserIds.length > 0 && rows.length === 0 && (
          <p className="text-sm text-base-content/60">No memory entries found.</p>
        )}
      </div>

      {deleteDialogOpen && isAdmin && (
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
                  {referredAccountIds.map((id) => (
                    <option key={id} value={String(id)}>Assigned account {id}</option>
                  ))}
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
                disabled={deleteCollectionMutation.isPending || (deletePermanently && deleteConfirmation !== 'DELETE')}
                onClick={handleDeleteCollection}
                className="btn btn-sm rounded-xl border-0 bg-error font-semibold text-error-content hover:bg-error/90"
              >
                {deleteCollectionMutation.isPending ? 'Deleting…' : 'Delete history'}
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
