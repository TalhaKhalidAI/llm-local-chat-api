import { useState } from 'react';
import { DataGridTable, type DataGridColumn } from '../../components/DataGridTable';
import { AppShell } from '../../components/MaestraiBrand';
import { INITIAL_PROJECTS } from './query';
import type { ProjectRow } from './types';

function Projects() {
  const [projects, setProjects] = useState<ProjectRow[]>(INITIAL_PROJECTS);
  const [selectedId, setSelectedId] = useState<string>(INITIAL_PROJECTS[0].id);
  const selected = projects.find((p) => p.id === selectedId) || projects[0];
  const [editName, setEditName] = useState(selected?.name || '');
  const [editInstructions, setEditInstructions] = useState(selected?.customInstructions || '');

  const selectProject = (row: ProjectRow) => {
    setSelectedId(row.id);
    setEditName(row.name);
    setEditInstructions(row.customInstructions);
  };

  const handleCreate = () => {
    const id = `p-${Date.now()}`;
    const next: ProjectRow = {
      id,
      name: 'New Project',
      chats: '0',
      updated: 'just now',
      customInstructions: '',
    };
    setProjects((prev) => [next, ...prev]);
    selectProject(next);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    setProjects((prev) =>
      prev.map((p) =>
        p.id === selected?.id ? { ...p, name: editName, customInstructions: editInstructions } : p
      )
    );
  };

  const handleTrash = () => {
    const remaining = projects.filter((p) => p.id !== selected?.id);
    setProjects(remaining);
    if (remaining[0]) selectProject(remaining[0]);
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
          value={editName}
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
          value={editInstructions}
          onChange={(e) => setEditInstructions(e.target.value)}
          className="textarea textarea-bordered bg-base-100 border-base-300 rounded-xl w-full text-sm font-medium leading-relaxed"
        />
      </label>

      <button type="submit" className="btn btn-primary w-full rounded-xl font-semibold">
        Save
      </button>

      <button
        type="button"
        onClick={handleTrash}
        className="btn w-full bg-base-100 border-primary/40 text-primary hover:bg-secondary rounded-xl font-semibold"
      >
        Move to trash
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
            onClick={handleCreate}
            className="btn btn-primary btn-sm sm:btn-md rounded-xl font-semibold px-5"
          >
            New project
          </button>
        </div>

        <DataGridTable
          columns={columns}
          data={projects}
          rowKey="id"
          defaultSortKey="name"
          searchPlaceholder="Search projects"
          onRowClick={(row) => selectProject(row)}
          actions={[{ label: 'Open', onClick: (row) => selectProject(row) }]}
        />
      </div>
    </AppShell>
  );
}

export default Projects;
