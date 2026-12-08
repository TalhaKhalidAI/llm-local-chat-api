import { useState } from 'react';
import { AppShell } from '../../components/MaestraiBrand';
import { usePermissions } from '../../store/authStore';
import { useAdminModelsQuery, useModelLifecycleMutation } from './query';

function AdminModels() {
  const [langModel, setLangModel] = useState('');
  const [visionModel, setVisionModel] = useState('');
  const [projectorFile, setProjectorFile] = useState('');
  const [gpuLayers, setGpuLayers] = useState<string | null>(null);
  const { hasPermission } = usePermissions();
  const modelsQuery = useAdminModelsQuery();
  const lifecycleMutation = useModelLifecycleMutation();
  const data = modelsQuery.data;
  const canLoad = hasPermission('admin.models.load');
  const canUnload = hasPermission('admin.models.unload');
  const selectedLanguageModel = langModel || data?.active.active_model || data?.models[0]?.id || '';
  const selectedVisionModel =
    visionModel || data?.visionActive.model_name || data?.vision.models[0] || '';
  const selectedProjector =
    projectorFile || data?.visionActive.mmproj_name || data?.vision.projectors[0] || '';
  const selectedGpuLayers = gpuLayers ?? String(data?.visionActive.gpu_layers ?? -1);
  const lifecycleError = lifecycleMutation.error && typeof lifecycleMutation.error === 'object' &&
    'message' in lifecycleMutation.error
    ? String(lifecycleMutation.error.message)
    : 'Model operation failed.';

  const runtimeDetails: [string, string][] = [
    ['Model file', data?.active.active_model ?? 'Not loaded'],
    ['Context size', String(data?.active.config.n_ctx ?? 'Not reported')],
    ['GPU layers', String(data?.active.config.n_gpu_layers ?? 'Not reported')],
    ['Batch size', String(data?.active.config.n_batch ?? 'Not reported')],
    ['Vision model', data?.visionActive.model_name ?? 'Not loaded'],
    ['Vision projector', data?.visionActive.mmproj_name ?? 'Not loaded'],
    ['API health', data?.health.status ?? 'Unknown'],
    ['Model health', data?.health.ready ? 'Ready' : 'Not ready'],
  ];

  return (
    <AppShell variant="admin" mobileTitle="Models and system">
      <div className="space-y-5 max-w-6xl">
        <h1 className="text-2xl font-bold text-base-content">Models and system</h1>

        {modelsQuery.isLoading && <p role="status" className="text-sm text-base-content/60">Loading model status…</p>}
        {modelsQuery.isError && (
          <p role="alert" className="alert alert-error text-sm">
            {modelsQuery.error instanceof Error ? modelsQuery.error.message : 'Could not load model status.'}
          </p>
        )}
        {lifecycleMutation.isError && (
          <p role="alert" className="alert alert-error text-sm">{lifecycleError}</p>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="card bg-base-100 border border-base-300 rounded-2xl p-5 space-y-4">
            <div>
              <h2 className="text-base font-bold text-base-content">Language model</h2>
              <p className="text-xs text-base-content/60 pt-0.5">
                Active: {data?.active.active_model ?? 'None'}
              </p>
            </div>
            <select
              value={selectedLanguageModel}
              onChange={(event) => setLangModel(event.target.value)}
              className="select select-bordered bg-base-100 border-base-300 rounded-xl w-full font-medium"
            >
              <option value="">Select a model</option>
              {(data?.models ?? []).map((model) => <option key={model.id} value={model.id}>{model.id}</option>)}
            </select>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={!canLoad || !selectedLanguageModel || lifecycleMutation.isPending}
                onClick={() => lifecycleMutation.mutate({
                  type: 'load-language',
                  modelName: selectedLanguageModel,
                })}
                className="btn btn-primary rounded-xl px-5 font-semibold"
              >
                {lifecycleMutation.isPending && lifecycleMutation.variables?.type === 'load-language'
                  ? 'Loading…'
                  : 'Load'}
              </button>
              <button
                type="button"
                disabled={!canUnload || lifecycleMutation.isPending || !data?.active.ready}
                onClick={() => lifecycleMutation.mutate({ type: 'unload-language' })}
                className="btn bg-base-100 border-base-300 hover:bg-base-200 rounded-xl px-5 font-semibold"
              >
                {lifecycleMutation.isPending && lifecycleMutation.variables?.type === 'unload-language'
                  ? 'Unloading…'
                  : 'Unload'}
              </button>
            </div>
          </div>

          <div className="card bg-base-100 border border-base-300 rounded-2xl p-5 space-y-3.5">
            <h2 className="text-base font-bold text-base-content">Vision model</h2>
            <select
              value={selectedVisionModel}
              onChange={(event) => setVisionModel(event.target.value)}
              className="select select-bordered bg-base-100 border-base-300 rounded-xl w-full font-medium"
            >
              <option value="">Select a vision model</option>
              {(data?.vision.models ?? []).map((model) => <option key={model} value={model}>{model}</option>)}
            </select>
            <select
              value={selectedProjector}
              onChange={(event) => setProjectorFile(event.target.value)}
              className="select select-bordered bg-base-100 border-base-300 rounded-xl w-full font-medium"
            >
              <option value="">Select a projector</option>
              {(data?.vision.projectors ?? []).map((projector) => (
                <option key={projector} value={projector}>{projector}</option>
              ))}
            </select>
            <label className="form-control block">
              <div className="label pt-0 pb-1">
                <span className="label-text text-xs font-medium">GPU layers (-1 = GPU, 0 = CPU)</span>
              </div>
              <input
                type="number"
                value={selectedGpuLayers}
                onChange={(event) => setGpuLayers(event.target.value)}
                className="input input-bordered bg-base-200 border-base-300 rounded-xl w-full"
              />
            </label>
            <div className="flex gap-2 pt-1">
              <button
                type="button"
                disabled={!canLoad || !selectedVisionModel || !selectedProjector || lifecycleMutation.isPending}
                onClick={() => lifecycleMutation.mutate({
                  type: 'load-vision',
                  modelName: selectedVisionModel,
                  projectorName: selectedProjector,
                  gpuLayers: Number(selectedGpuLayers),
                })}
                className="btn btn-primary rounded-xl px-5 font-semibold"
              >
                {lifecycleMutation.isPending && lifecycleMutation.variables?.type === 'load-vision'
                  ? 'Loading…'
                  : 'Load'}
              </button>
              <button
                type="button"
                disabled={!canUnload || lifecycleMutation.isPending || !data?.visionActive.is_loaded}
                onClick={() => lifecycleMutation.mutate({ type: 'unload-vision' })}
                className="btn bg-base-100 border-base-300 hover:bg-base-200 rounded-xl px-5 font-semibold"
              >
                {lifecycleMutation.isPending && lifecycleMutation.variables?.type === 'unload-vision'
                  ? 'Unloading…'
                  : 'Unload'}
              </button>
            </div>
          </div>
        </div>

        <div className="card bg-base-100 border border-base-300 rounded-2xl p-5">
          <h2 className="text-base font-bold text-base-content">Safety kill switch</h2>
          <p className="mt-1 text-sm text-base-content/60">
            The current API does not expose a kill-switch reset endpoint, so this action is unavailable.
          </p>
        </div>

        <div className="card space-y-4 rounded-2xl border border-base-300 bg-base-100 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-base-content">Runtime details</h2>
              <p className="text-xs text-base-content/60">Live values from the API</p>
            </div>
            <button
              type="button"
              disabled={modelsQuery.isFetching}
              onClick={() => void modelsQuery.refetch()}
              className="btn btn-sm rounded-xl border-base-300 bg-base-100 font-medium"
            >
              {modelsQuery.isFetching ? 'Refreshing…' : 'Refresh'}
            </button>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {runtimeDetails.map(([label, value]) => (
              <div key={label} className="rounded-xl border border-base-300 bg-base-200 p-3">
                <div className="text-xs font-medium text-base-content/60">{label}</div>
                <div className="mt-1 truncate text-sm font-semibold text-base-content">{value}</div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </AppShell>
  );
}

export default AdminModels;
