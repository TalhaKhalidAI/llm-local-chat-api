import { useEffect, useState } from 'react';
import type { AdvancedSettingsState } from './types';
import { DEFAULT_ADVANCED_SETTINGS } from './query';

interface AdvancedSettingsDrawerProps {
  open: boolean;
  value: AdvancedSettingsState;
  onClose: () => void;
  onApply: (next: AdvancedSettingsState) => void;
}

export function AdvancedSettingsDrawer({
  open,
  value,
  onClose,
  onApply,
}: AdvancedSettingsDrawerProps) {
  const [draft, setDraft] = useState<AdvancedSettingsState>(value);
  const [newPrompt, setNewPrompt] = useState('');
  const [editingIdx, setEditingIdx] = useState<number | null>(null);

  useEffect(() => {
    if (open) setDraft(value);
  }, [open, value]);

  if (!open) return null;

  const handleAddPrompt = () => {
    const trimmed = newPrompt.trim();
    if (!trimmed) return;
    setDraft((prev) => ({
      ...prev,
      systemPrompts: [...prev.systemPrompts, trimmed],
    }));
    setNewPrompt('');
  };

  const handleRemovePrompt = (idxToRemove: number) => {
    setDraft((prev) => ({
      ...prev,
      systemPrompts: prev.systemPrompts.filter((_, idx) => idx !== idxToRemove),
    }));
  };

  return (
    <div className="fixed inset-0 z-[150] flex justify-end bg-black/40 backdrop-blur-sm">
      <div className="flex-1" onClick={onClose} />
      
      {/* Main Drawer Container - Flex Col, No Scroll Here */}
      <div className="w-full max-w-md bg-base-100 h-full border-l border-base-300 flex flex-col shadow-2xl">
        
        {/* 1. Header - Fixed */}
        <div className="flex items-center justify-between p-6 pb-4 border-b border-base-300/60 shrink-0">
          <h2 className="text-lg font-bold text-base-content">Advanced settings</h2>
          <button
            type="button"
            onClick={onClose}
            className="btn btn-sm bg-base-100 border-base-300 rounded-xl font-medium"
          >
            Close
          </button>
        </div>

        {/* 2. Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          <div className="rounded-xl bg-secondary border border-primary/20 p-3 text-xs text-base-content leading-relaxed">
            File and Code modes use only temperature and max tokens. Code mode defaults to 0.2 and 1024.
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <label className="form-control block">
              <div className="label pt-0 pb-1">
                <span className="label-text text-xs font-medium">Temperature (0 to 2)</span>
              </div>
              <input
                type="text"
                value={draft.temperature}
                onChange={(e) => setDraft({ ...draft, temperature: e.target.value })}
                className="input input-bordered bg-base-100 border-base-300 rounded-xl w-full text-sm"
              />
            </label>

            <label className="form-control block">
              <div className="label pt-0 pb-1">
                <span className="label-text text-xs font-medium">Max tokens</span>
              </div>
              <input
                type="text"
                value={draft.maxTokens}
                onChange={(e) => setDraft({ ...draft, maxTokens: e.target.value })}
                className="input input-bordered bg-base-100 border-base-300 rounded-xl w-full text-sm"
              />
            </label>

            <label className="form-control block">
              <div className="label pt-0 pb-1">
                <span className="label-text text-xs font-medium">Top p (0 to 1)</span>
              </div>
              <input
                type="text"
                value={draft.topP}
                onChange={(e) => setDraft({ ...draft, topP: e.target.value })}
                className="input input-bordered bg-base-100 border-base-300 rounded-xl w-full text-sm"
              />
            </label>

            <label className="form-control block">
              <div className="label pt-0 pb-1">
                <span className="label-text text-xs font-medium">Top k</span>
              </div>
              <input
                type="text"
                value={draft.topK}
                onChange={(e) => setDraft({ ...draft, topK: e.target.value })}
                className="input input-bordered bg-base-100 border-base-300 rounded-xl w-full text-sm"
              />
            </label>

            <label className="form-control block">
              <div className="label pt-0 pb-1">
                <span className="label-text text-xs font-medium">Repeat penalty</span>
              </div>
              <input
                type="text"
                value={draft.repeatPenalty}
                onChange={(e) => setDraft({ ...draft, repeatPenalty: e.target.value })}
                className="input input-bordered bg-base-100 border-base-300 rounded-xl w-full text-sm"
              />
            </label>

            <label className="form-control block">
              <div className="label pt-0 pb-1">
                <span className="label-text text-xs font-medium">Stop sequences</span>
              </div>
              <input
                type="text"
                placeholder="comma separated"
                value={draft.stopSequences}
                onChange={(e) => setDraft({ ...draft, stopSequences: e.target.value })}
                className="input input-bordered bg-base-200 border-base-300 rounded-xl w-full text-sm"
              />
            </label>
          </div>

          <div className="space-y-2.5 pt-1">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-base-content/60">
              System prompts (applied in order)
            </div>

            {/* ✅ FIX: Sirf Prompts wali list ko max-height aur scroll diya hai */}
            <div className="max-h-[250px] overflow-y-auto space-y-2 pr-2">
              {draft.systemPrompts.length === 0 && (
                <div className="text-sm text-base-content/50 italic py-2">
                  No system prompts added.
                </div>
              )}

              {draft.systemPrompts.map((sp, idx) => (
                <div
                  key={idx}
                  className="flex items-center justify-between gap-2 p-2.5 rounded-xl border border-base-300 bg-base-100"
                >
                  {editingIdx === idx ? (
                    <input
                      type="text"
                      value={sp}
                      onChange={(e) => {
                        const next = [...draft.systemPrompts];
                        next[idx] = e.target.value;
                        setDraft({ ...draft, systemPrompts: next });
                      }}
                      onBlur={() => setEditingIdx(null)}
                      autoFocus
                      className="input input-xs input-bordered w-full"
                    />
                  ) : (
                    <span className="text-sm text-base-content truncate">{sp}</span>
                  )}
                  
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setEditingIdx(editingIdx === idx ? null : idx)}
                      className="btn btn-xs bg-base-100 border-base-300 rounded-lg"
                    >
                      {editingIdx === idx ? 'Done' : 'Edit'}
                    </button>
                    
                    <button
                      type="button"
                      onClick={() => handleRemovePrompt(idx)}
                      className="btn btn-xs bg-red-500/10 text-red-500 border-red-500/20 hover:bg-red-500/20 rounded-lg"
                    >
                      Remove
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {/* Add Prompt Input (List ke bahar) */}
            <input
              type="text"
              placeholder="Add system prompt"
              value={newPrompt}
              onChange={(e) => setNewPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAddPrompt();
                }
              }}
              className="input input-bordered bg-base-100 border-base-300 rounded-xl w-full text-sm mt-2"
            />
          </div>
        </div>

        {/* 3. Footer Buttons - Fixed */}
        <div className="flex items-center gap-2.5 p-6 border-t border-base-300/60 shrink-0">
          <button
            type="button"
            onClick={() => setDraft(DEFAULT_ADVANCED_SETTINGS)}
            className="btn bg-base-100 border-base-300 hover:bg-base-200 rounded-xl font-medium"
          >
            Reset
          </button>
          <button
            type="button"
            onClick={() => {
              const pendingPrompt = newPrompt.trim();
              const nextSettings = pendingPrompt
                ? { ...draft, systemPrompts: [...draft.systemPrompts, pendingPrompt] }
                : draft;
              setNewPrompt('');
              onApply(nextSettings);
              onClose();
            }}
            className="btn btn-primary flex-1 rounded-xl font-semibold"
          >
            Apply
          </button>
        </div>
      </div>
    </div>
  );
}