import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { AdvancedSettingsState, ComposerMode } from '../pages/Chat/types';

interface ChatSettingsState {
  advancedSettings: AdvancedSettingsState;
  mode: ComposerMode;
  useWeb: boolean;
  useDocs: boolean;
  useAgent: boolean;
  agentSteps: number;
  selectedModelOverride: string;
  setAdvancedSettings: (settings: AdvancedSettingsState) => void;
  resetAdvancedSettings: () => void;
  setMode: (mode: ComposerMode) => void;
  setUseWeb: (useWeb: boolean) => void;
  setUseDocs: (useDocs: boolean) => void;
  setUseAgent: (useAgent: boolean) => void;
  setAgentSteps: (agentSteps: number) => void;
  setSelectedModelOverride: (model: string) => void;
}

export const DEFAULT_CHAT_SETTINGS: AdvancedSettingsState = {
  temperature: '0.4',
  maxTokens: '512',
  topP: '0.9',
  topK: '40',
  repeatPenalty: '1.1',
  stopSequences: '',
  systemPrompts: ['You are a helpful AI assistant.', 'Be concise.'],
};

export const useChatSettingsStore = create<ChatSettingsState>()(
  persist(
    (set) => ({
      advancedSettings: DEFAULT_CHAT_SETTINGS,
      mode: 'chat',
      useWeb: false,
      useDocs: false,
      useAgent: true,
      agentSteps: 3,
      selectedModelOverride: '',
      setAdvancedSettings: (advancedSettings) => set({ advancedSettings }),
      resetAdvancedSettings: () => set({ advancedSettings: DEFAULT_CHAT_SETTINGS }),
      setMode: (mode) => set({ mode }),
      setUseWeb: (useWeb) => set({ useWeb }),
      setUseDocs: (useDocs) => set({ useDocs }),
      setUseAgent: (useAgent) => set({ useAgent }),
      setAgentSteps: (agentSteps) => set({ agentSteps: Math.max(1, Math.min(6, agentSteps)) }),
      setSelectedModelOverride: (selectedModelOverride) => set({ selectedModelOverride }),
    }),
    {
      name: 'chat-settings',
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({
        advancedSettings: state.advancedSettings,
        mode: state.mode,
        useWeb: state.useWeb,
        useDocs: state.useDocs,
        useAgent: state.useAgent,
        agentSteps: state.agentSteps,
        selectedModelOverride: state.selectedModelOverride,
      }),
    },
  ),
);
