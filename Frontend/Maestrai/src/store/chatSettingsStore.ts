import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { AdvancedSettingsState } from '../pages/Chat/types';

interface ChatSettingsState {
  advancedSettings: AdvancedSettingsState;
  setAdvancedSettings: (settings: AdvancedSettingsState) => void;
  resetAdvancedSettings: () => void;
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
      setAdvancedSettings: (advancedSettings) => set({ advancedSettings }),
      resetAdvancedSettings: () => set({ advancedSettings: DEFAULT_CHAT_SETTINGS }),
    }),
    {
      name: 'chat-settings',
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({ advancedSettings: state.advancedSettings }),
    },
  ),
);
