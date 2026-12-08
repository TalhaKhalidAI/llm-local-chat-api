import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { DataGridTable, type DataGridColumn } from '../../components/DataGridTable';
import { AppShell } from '../../components/MaestraiBrand';
import { usePermissions } from '../../store/authStore';
import {
  adminConversationToRow,
  useAdminConversationActionMutation,
  useAdminConversationMessagesQuery,
  useAdminConversationQuery,
  useAdminConversationUsersQuery,
} from './query';
import type { AdminConversationRow } from './types';

function AdminConversations() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const projectId = searchParams.get('project_id') || undefined;
  const { isAdmin, hasPermission } = usePermissions();
  const [scopeTab, setScopeTab] = useState<'all' | 'one'>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [userId, setUserId] = useState('');
  const [showDeleted, setShowDeleted] = useState(false);
  const usersQuery = useAdminConversationUsersQuery();
  const conversationsQuery = useAdminConversationQuery({
    deleted: showDeleted,
    userId: scopeTab === 'one' && userId ? Number(userId) : undefined,
    projectId,
  });
  const actionMutation = useAdminConversationActionMutation();
  const rows = useMemo(
    () => (conversationsQuery.data?.conversations ?? []).map(adminConversationToRow),
    [conversationsQuery.data],
  );
  const selected = rows.find((row) => row.id === selectedId) ?? rows[0];
  const messagesQuery = useAdminConversationMessagesQuery(selected?.id);
  const userMessages = messagesQuery.data?.messages ?? [];
  const lastUserMessage = [...userMessages].reverse().find((message) => message.role === 'user');
  const lastAssistantMessage = [...userMessages].reverse().find((message) => message.role === 'assistant');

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
          {lastUserMessage?.content || selected?.previewPrompt || 'No message preview available.'}
        </div>
        <div className="card bg-base-100 border border-base-300 rounded-xl p-3 space-y-1">
          <div className="text-sm font-semibold text-base-content">{lastAssistantMessage?.content || selected?.previewReply || 'No assistant response available.'}</div>
          <div className="text-xs text-base-content/60">
            {lastAssistantMessage ? `${lastAssistantMessage.tool_calls.length} tool calls · ${lastAssistantMessage.citations.length} citations` : ''}
          </div>
        </div>
      </div>

      <div className="space-y-2.5 pt-4">
        <button
          type="button"
          onClick={() => selected && navigate(`/chat?conversation_id=${encodeURIComponent(selected.id)}`)}
          disabled={!selected}
          className="btn btn-primary w-full rounded-xl font-semibold"
        >
          Open in chat
        </button>
        {showDeleted && (isAdmin || hasPermission('admin.users.restore')) && <button
          type="button"
          disabled={!selected || actionMutation.isPending}
          onClick={() => selected && actionMutation.mutate({ id: selected.id, action: 'restore' })}
          className="btn w-full bg-base-100 border-base-300 hover:bg-base-200 rounded-xl font-semibold"
        >
          Restore
        </button>}
        {(isAdmin || hasPermission('admin.users.delete')) && <button
          type="button"
          disabled={!selected || actionMutation.isPending}
          onClick={() => selected && actionMutation.mutate({
            id: selected.id,
            action: showDeleted ? 'delete_forever' : 'delete',
          })}
          className="btn w-full bg-base-100 border-primary/40 text-primary hover:bg-secondary rounded-xl font-semibold"
        >
          {showDeleted ? 'Delete forever' : 'Move to trash'}
        </button>}
      </div>
    </div>
  );

  return (
    <AppShell variant="admin" mobileTitle="Conversations" rightPanel={previewPanel}>
      <div className="space-y-4">
        <h1 className="text-2xl font-bold text-base-content">Conversations</h1>
        {projectId && (
          <div className="alert border border-base-300 bg-base-100 text-sm">
            <span>Showing conversations for project {projectId}</span>
            <button
              type="button"
              onClick={() => {
                const nextParams = new URLSearchParams(searchParams);
                nextParams.delete('project_id');
                setSearchParams(nextParams);
              }}
              className="btn btn-xs rounded-lg border-base-300 bg-base-100"
            >
              Clear project
            </button>
          </div>
        )}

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

        {scopeTab === 'one' && (
          <select
            value={userId}
            onChange={(event) => setUserId(event.target.value)}
            className="select select-sm select-bordered rounded-xl border-base-300 bg-base-100"
          >
            <option value="">All users</option>
            {(usersQuery.data?.users ?? []).map((user) => (
              <option key={user.id} value={String(user.id)}>{user.username}</option>
            ))}
          </select>
        )}
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={showDeleted}
            onChange={(event) => setShowDeleted(event.target.checked)}
            disabled={Boolean(projectId)}
            className="checkbox checkbox-sm"
          />
          Show deleted conversations
        </label>

        {conversationsQuery.isLoading && <p role="status" className="text-sm text-base-content/60">Loading conversations…</p>}
        {conversationsQuery.isError && (
          <p role="alert" className="alert alert-error text-sm">
            {conversationsQuery.error instanceof Error ? conversationsQuery.error.message : 'Could not load conversations.'}
          </p>
        )}
        <DataGridTable
          columns={columns}
          data={rows}
          rowKey="id"
          defaultSortKey="updated"
          defaultSortDirection="desc"
          defaultGroupBy={['user']}
          searchPlaceholder="Search titles"
          onRowClick={(row) => setSelectedId(row.id)}
        />
        {!conversationsQuery.isLoading && !conversationsQuery.isError && rows.length === 0 && (
          <p className="text-sm text-base-content/60">No conversations found.</p>
        )}
      </div>
    </AppShell>
  );
}

export default AdminConversations;
