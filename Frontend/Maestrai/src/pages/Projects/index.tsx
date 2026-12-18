import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { DataGridTable, type DataGridColumn } from '../../components/DataGridTable';
import { AppShell } from '../../components/MaestraiBrand';
import {
  projectToRow,
  useCreateProjectMutation,
  useDeleteProjectMutation,
  useProjectQuery,
  useProjectsQuery,
  useUpdateProjectMutation,
} from './query';
import type { ProjectRow } from './types';

function Projects() {
  const navigate = useNavigate();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editName, setEditName] = useState<string | null>(null);
  const [editInstructions, setEditInstructions] = useState<string | null>(null);
  const [editDialogOpen, setEditDialogOpen] = useState(false);
  const projectsQuery = useProjectsQuery();
  const createProject = useCreateProjectMutation();
  const updateProject = useUpdateProjectMutation();
  const deleteProject = useDeleteProjectMutation();
  const projects = useMemo(
    () => (projectsQuery.data?.projects ?? []).map(projectToRow),
    [projectsQuery.data],
  );
  const selected = projects.find((p) => p.id === selectedId) || projects[0];
  const selectedProjectQuery = useProjectQuery(selected?.id);
  const projectDetails = selected && selectedProjectQuery.data?.id === selected.id
    ? projectToRow(selectedProjectQuery.data)
    : selected;
  const currentEditName = editName ?? projectDetails?.name ?? '';
  const currentEditInstructions = editInstructions ?? projectDetails?.customInstructions ?? '';

  const selectProject = (row: ProjectRow) => {
    setSelectedId(row.id);
    setEditName(row.name);
    setEditInstructions(row.customInstructions);
  };

  const handleCreate = () => {
    createProject.mutate('New Project', {
      onSuccess: (project) => {
        setSelectedId(project.id);
        setEditName(null);
        setEditInstructions(null);
      },
    });
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    updateProject.mutate({
      id: selected.id,
      name: currentEditName,
      customInstructions: currentEditInstructions,
    }, {
      onSuccess: () => setEditDialogOpen(false),
    });
  };

  const handleTrash = (projectId: string) => {
    if (!window.confirm('Move this project to trash?')) return;
    deleteProject.mutate(projectId, {
      onSuccess: () => {
        if (selectedId === projectId) {
          setSelectedId(null);
          setEditName(null);
          setEditInstructions(null);
        }
      },
    });
  };

  const columns: DataGridColumn<ProjectRow>[] = [
    { key: 'name', label: 'Name', render: (v) => <span className="font-semibold">{v}</span> },
    { key: 'chats', label: 'Chats', render: (v) => <span className="font-semibold">{v}</span> },
    { key: 'updated', label: 'Updated', render: (v) => <span className="font-semibold">{v}</span> },
  ];

  const rightInspector = selected ? (
    <form onSubmit={handleSave} className="space-y-4">
      <div className="text-[11px] font-semibold uppercase tracking-wider text-base-content/60">
        Edit project
      </div>
      <label className="form-control block">
        <div className="label pt-0 pb-1">
          <span className="label-text text-sm font-medium">Name</span>
        </div>
        <input
          type="text"
          value={currentEditName}
          onChange={(e) => setEditName(e.target.value)}
          className="input input-bordered bg-base-100 border-base-300 rounded-xl w-full text-sm font-medium"
        />
      </label>

      <label className="form-control block">
        <div className="label pt-0 pb-1">
          <span className="label-text text-sm font-medium">Custom instructions</span>
        </div>
        <textarea
          rows={5}
          value={currentEditInstructions}
          onChange={(e) => setEditInstructions(e.target.value)}
          className="textarea textarea-bordered bg-base-100 border-base-300 rounded-xl w-full text-sm font-medium leading-relaxed"
        />
      </label>

      <button type="submit" disabled={updateProject.isPending} className="btn btn-primary w-full rounded-xl font-semibold">
        {updateProject.isPending ? 'Saving…' : 'Save'}
      </button>

      <button
        type="button"
        disabled={deleteProject.isPending}
        onClick={() => handleTrash(selected.id)}
        className="btn w-full bg-base-100 border-primary/40 text-primary hover:bg-secondary rounded-xl font-semibold"
      >
        {deleteProject.isPending ? 'Moving…' : 'Move to trash'}
      </button>
    </form>
  ) : null;

  return (
    <AppShell variant="app" mobileTitle="Projects" rightPanel={rightInspector}>
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-bold text-base-content">Projects</h1>
          <button
            type="button"
            disabled={createProject.isPending}
            onClick={handleCreate}
            className="btn btn-primary btn-sm sm:btn-md rounded-xl font-semibold px-5"
          >
            {createProject.isPending ? 'Creating…' : 'New project'}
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
          data={projects}
          rowKey="id"
          defaultSortKey="name"
          searchPlaceholder="Search projects"
          onRowClick={(row) => selectProject(row)}
          actions={[
            {
              label: 'Open',
              onClick: (row) => navigate(`/chat?project_id=${encodeURIComponent(row.id)}`),
            },
            {
              label: 'Edit',
              onClick: (row) => {
                selectProject(row);
                setEditDialogOpen(true);
              },
            },
            {
              label: 'Delete',
              variant: 'error',
              disabled: () => deleteProject.isPending,
              onClick: (row) => handleTrash(row.id),
            },
          ]}
        />
        {selectedProjectQuery.isError && (
          <p role="alert" className="alert alert-error text-sm">
            {selectedProjectQuery.error instanceof Error
              ? selectedProjectQuery.error.message
              : 'Could not load project details.'}
          </p>
        )}
        {createProject.isError && (
          <p role="alert" className="alert alert-error text-sm">
            {createProject.error instanceof Error ? createProject.error.message : 'Could not create project.'}
          </p>
        )}
        {deleteProject.isError && (
          <p role="alert" className="alert alert-error text-sm">
            {deleteProject.error instanceof Error ? deleteProject.error.message : 'Could not delete project.'}
          </p>
        )}
        {!projectsQuery.isLoading && !projectsQuery.isError && projects.length === 0 && (
          <p className="text-sm text-base-content/60">No projects yet. Create one to get started.</p>
        )}
      </div>
      {editDialogOpen && selected && (
        <dialog open className="modal modal-open">
          <form onSubmit={handleSave} className="modal-box max-w-xl rounded-2xl border border-base-300 bg-base-100 p-5">
            <h2 className="text-lg font-bold text-base-content">Edit project</h2>
            <p className="mt-1 text-sm text-base-content/60">{selected.name}</p>
            {selectedProjectQuery.isLoading && (
              <p role="status" className="mt-3 text-sm text-base-content/60">Loading project details…</p>
            )}
            <label className="form-control mt-4 block">
              <span className="label-text text-sm font-medium">Name</span>
              <input
                type="text"
                required
                value={currentEditName}
                onChange={(event) => setEditName(event.target.value)}
                className="input input-bordered mt-1 w-full rounded-xl border-base-300 bg-base-100"
              />
            </label>
            <label className="form-control mt-3 block">
              <span className="label-text text-sm font-medium">Custom instructions</span>
              <textarea
                rows={5}
                value={currentEditInstructions}
                onChange={(event) => setEditInstructions(event.target.value)}
                className="textarea textarea-bordered mt-1 w-full rounded-xl border-base-300 bg-base-100"
              />
            </label>
            {updateProject.isError && (
              <p role="alert" className="alert alert-error mt-3 text-sm">
                {updateProject.error instanceof Error ? updateProject.error.message : 'Could not update project.'}
              </p>
            )}
            <div className="modal-action">
              <button
                type="button"
                onClick={() => setEditDialogOpen(false)}
                className="btn rounded-xl border-base-300 bg-base-100"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={updateProject.isPending || selectedProjectQuery.isLoading}
                className="btn btn-primary rounded-xl"
              >
                {updateProject.isPending ? 'Saving…' : 'Save changes'}
              </button>
            </div>
          </form>
          <form method="dialog" className="modal-backdrop">
            <button type="button" aria-label="Close edit project dialog" onClick={() => setEditDialogOpen(false)}>
              close
            </button>
          </form>
        </dialog>
      )}
    </AppShell>
  );
}

export default Projects;
