import { useState } from 'react';
import { AppShell } from '../../components/MaestraiBrand';

function AdminModels() {
  const [langModel, setLangModel] = useState('[model file]');
  const [visionModel, setVisionModel] = useState('[model file]');
  const [projectorFile, setProjectorFile] = useState('[projector file]');
  const [gpuLayers, setGpuLayers] = useState('-1');
  const [killCode, setKillCode] = useState('');

  return (
    <AppShell variant="admin" mobileTitle="Models and system">
      <div className="space-y-5 max-w-6xl">
        <h1 className="text-2xl font-bold text-base-content">Models and system</h1>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Language Model Card */}
          <div className="card bg-base-100 border border-base-300 rounded-2xl p-5 space-y-4">
            <div>
              <h2 className="text-base font-bold text-base-content">Language model</h2>
              <p className="text-xs text-base-content/60 pt-0.5">Active: [model]</p>
            </div>

            <select
              value={langModel}
              onChange={(e) => setLangModel(e.target.value)}
              className="select select-bordered bg-base-100 border-base-300 rounded-xl w-full font-medium"
            >
              <option value="[model file]">[model file]</option>
              <option value="Meta-Llama-3.1-8B-Instruct-Q4_K_M.gguf">
                Meta-Llama-3.1-8B-Instruct-Q4_K_M.gguf
              </option>
              <option value="qwen2.5-coder-7b-instruct-q4_k_m.gguf">
                qwen2.5-coder-7b-instruct-q4_k_m.gguf
              </option>
            </select>

            <div className="flex gap-2">
              <button type="button" className="btn btn-primary rounded-xl px-5 font-semibold">
                Load
              </button>
              <button
                type="button"
                className="btn bg-base-100 border-base-300 hover:bg-base-200 rounded-xl px-5 font-semibold"
              >
                Unload
              </button>
            </div>
          </div>

          {/* Vision Model Card */}
          <div className="card bg-base-100 border border-base-300 rounded-2xl p-5 space-y-3.5">
            <h2 className="text-base font-bold text-base-content">Vision model</h2>

            <select
              value={visionModel}
              onChange={(e) => setVisionModel(e.target.value)}
              className="select select-bordered bg-base-100 border-base-300 rounded-xl w-full font-medium"
            >
              <option value="[model file]">[model file]</option>
              <option value="Qwen2-VL-2B-Instruct-Q4_K_M.gguf">
                Qwen2-VL-2B-Instruct-Q4_K_M.gguf
              </option>
            </select>

            <select
              value={projectorFile}
              onChange={(e) => setProjectorFile(e.target.value)}
              className="select select-bordered bg-base-100 border-base-300 rounded-xl w-full font-medium"
            >
              <option value="[projector file]">[projector file]</option>
              <option value="mmproj-Qwen2-VL-2B-Instruct-f16.gguf">
                mmproj-Qwen2-VL-2B-Instruct-f16.gguf
              </option>
            </select>

            <label className="form-control block">
              <div className="label pt-0 pb-1">
                <span className="label-text text-xs font-medium">GPU layers (-1 = GPU, 0 = CPU)</span>
              </div>
              <input
                type="text"
                value={gpuLayers}
                onChange={(e) => setGpuLayers(e.target.value)}
                className="input input-bordered bg-base-200 border-base-300 rounded-xl w-full"
              />
            </label>

            <div className="flex gap-2 pt-1">
              <button type="button" className="btn btn-primary rounded-xl px-5 font-semibold">
                Load
              </button>
              <button
                type="button"
                className="btn bg-base-100 border-base-300 hover:bg-base-200 rounded-xl px-5 font-semibold"
              >
                Unload
              </button>
            </div>
          </div>
        </div>

        {/* Safety Kill Switch */}
        <div className="card bg-base-100 border border-base-300 rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-base font-bold text-base-content">Safety kill switch</h2>
            <p className="text-xs text-base-content/60">
              The system sets it automatically. Resetting needs a code sent by email.
            </p>
          </div>
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
            <input
              type="text"
              maxLength={6}
              placeholder="000000"
              value={killCode}
              onChange={(e) => setKillCode(e.target.value)}
              className="input input-bordered bg-base-200 border-base-300 rounded-xl w-36 font-mono"
            />
            <button
              type="button"
              className="btn bg-base-100 border-base-300 hover:bg-base-200 rounded-xl font-medium"
            >
              Send code
            </button>
            <button type="button" className="btn btn-primary rounded-xl px-5 font-semibold">
              Reset
            </button>
          </div>
        </div>

        {/* Runtime details */}
        <div className="card space-y-4 rounded-2xl border border-base-300 bg-base-100 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-base-content">Runtime details</h2>
              <p className="text-xs text-base-content/60">Current model and service status</p>
            </div>
            <button
              type="button"
              className="btn btn-sm rounded-xl border-base-300 bg-base-100 font-medium"
            >
              Refresh
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {[
              ['Model file', '[value]'],
              ['Hardware setup', '[value]'],
              ['Memory in use', '[value]'],
              ['Queue length', '[value]'],
              ['Vision model', '[value]'],
              ['Vision projector', '[value]'],
              ['API health', '[status]'],
              ['Model health', '[status]'],
            ].map(([label, value]) => (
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
