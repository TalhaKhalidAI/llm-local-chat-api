import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { DataGridTable, type DataGridColumn } from '../../components/DataGridTable';
import { AppShell } from '../../components/MaestraiBrand';
import { usePermissions } from '../../store/authStore';
import { useProjectQuery, useUpdateProjectMutation } from '../Projects/query';
import {
  adminProjectToRow,
  useAdminProjectActionMutation,
  useAdminProjectsQuery,
  useCreateAdminProjectMutation,
} from './query';
import type { AdminProjectRow } from './types';

function AdminProjectEditDialog({
  projectId,
  onClose,
}: {
  projectId: string;
  onClose: () => void;
}) {
  const projectQuery = useProjectQuery(projectId);
  const updateProject = useUpdateProjectMutation();
  const [name, setName] = useState<string | null>(null);
  const [customInstructions, setCustomInstructions] = useState<string | null>(null);
  const project = projectQuery.data;
  const nameValue = name ?? project?.name ?? '';
  const instructionsValue = customInstructions ?? project?.custom_instructions ?? '';

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!project) return;
    updateProject.mutate({
      id: project.id,
      name: nameValue,
      customInstructions: instructionsValue,
    }, { onSuccess: onClose });
  };

  return (
    <dialog open className="modal modal-open">
      <form onSubmit={handleSubmit} className="modal-box max-w-xl rounded-2xl border border-base-300 bg-base-100 p-5">
        <h2 className="text-lg font-bold text-base-content">Edit project</h2>
        {projectQuery.isLoading && (
          <p role="status" className="mt-3 text-sm text-base-content/60">Loading project details…</p>
        )}
        {projectQuery.isError && (
          <p role="alert" className="alert alert-error mt-3 text-sm">
            {projectQuery.error instanceof Error
              ? projectQuery.error.message
              : 'Could not load project details.'}
          </p>
        )}
        {project && (
          <>
            <label className="form-control mt-4 block">
              <span className="label-text text-sm font-medium">Name</span>
              <input
                type="text"
                required
                value={nameValue}
                onChange={(event) => setName(event.target.value)}
                className="input input-bordered mt-1 w-full rounded-xl border-base-300 bg-base-100"
              />
            </label>
            <label className="form-control mt-3 block">
              <span className="label-text text-sm font-medium">Custom instructions</span>
              <textarea
                rows={5}
                value={instructionsValue}
                onChange={(event) => setCustomInstructions(event.target.value)}
                className="textarea textarea-bordered mt-1 w-full rounded-xl border-base-300 bg-base-100"
              />
            </label>
          </>
        )}
        {updateProject.isError && (
          <p role="alert" className="alert alert-error mt-3 text-sm">
            {updateProject.error instanceof Error
              ? updateProject.error.message
              : 'Could not update project.'}
          </p>
        )}
        <div className="modal-action">
          <button type="button" onClick={onClose} className="btn rounded-xl border-base-300 bg-base-100">
            Cancel
          </button>
          <button
            type="submit"
            disabled={!project || projectQuery.isLoading || updateProject.isPending}
            className="btn btn-primary rounded-xl"
          >
            {updateProject.isPending ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      </form>
      <form method="dialog" className="modal-backdrop">
        <button type="button" aria-label="Close edit project dialog" onClick={onClose}>close</button>
      </form>
    </dialog>
  );
}

function AdminProjects() {
  const navigate = useNavigate();
  const [ownerFilter, setOwnerFilter] = useState('me');
  const [tab, setTab] = useState<'active' | 'trash'>('active');
  const [editingProjectId, setEditingProjectId] = useState<string | null>(null);
  const { isAdmin } = usePermissions();
  const projectsQuery = useAdminProjectsQuery(tab, ownerFilter === 'all');
  const createProject = useCreateAdminProjectMutation();
  const projectAction = useAdminProjectActionMutation();
  const rows = useMemo(
    () => (projectsQuery.data?.projects ?? []).map((project) =>
      adminProjectToRow(project, tab === 'trash' ? 'trash' : 'active')
    ),
    [projectsQuery.data, tab],
  );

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
          <h1 className="text-2xl font-bold text-base-content">
            Projects{ownerFilter === 'all' ? ', all users' : ''}
          </h1>

          <div className="flex items-center gap-2">
            <select
              value={ownerFilter}
              onChange={(e) => setOwnerFilter(e.target.value)}
              disabled={!isAdmin}
              className="select select-sm select-bordered bg-base-100 border-base-300 rounded-xl font-medium"
            >
              <option value="me">Owner: me</option>
              {isAdmin && <option value="all">Owner: all</option>}
            </select>
            <button
              type="button"
              disabled={createProject.isPending}
              onClick={() => createProject.mutate('New Admin Project')}
              className="btn btn-primary btn-sm rounded-xl font-semibold px-4"
            >
              {createProject.isPending ? 'Creating…' : 'New project'}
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

        {projectsQuery.isLoading && <p role="status" className="text-sm text-base-content/60">Loading projects…</p>}
        {projectsQuery.isError && (
          <p role="alert" className="alert alert-error text-sm">
            {projectsQuery.error instanceof Error ? projectsQuery.error.message : 'Could not load projects.'}
          </p>
        )}
        <DataGridTable
          columns={columns}
          data={visibleRows}
          rowKey="id"
          defaultSortKey="name"
          defaultGroupBy={['user']}
          searchPlaceholder="Search projects"
          actions={tab === 'trash'
            ? [
                { label: 'Restore', onClick: (row) => projectAction.mutate({ id: row.id, action: 'restore' }) },
                ...(isAdmin ? [{
                  label: 'Delete forever',
                  variant: 'error' as const,
                  onClick: (row: AdminProjectRow) => projectAction.mutate({ id: row.id, action: 'delete_forever' }),
                }] : []),
              ]
            : [
            {
              label: 'Open',
              onClick: (row) => navigate(`/admin/conversations?project_id=${encodeURIComponent(row.id)}`),
            },
            { label: 'Edit', onClick: (row) => setEditingProjectId(row.id) },
            {
              label: 'Delete',
              onClick: (row) => projectAction.mutate({ id: row.id, action: 'delete' }),
            },
          ]}
        />
        {!projectsQuery.isLoading && !projectsQuery.isError && rows.length === 0 && (
          <p className="text-sm text-base-content/60">No projects found.</p>
        )}
      </div>
      {editingProjectId && (
        <AdminProjectEditDialog
          key={editingProjectId}
          projectId={editingProjectId}
          onClose={() => setEditingProjectId(null)}
        />
      )}
    </AppShell>
  );
}

export default AdminProjects;
