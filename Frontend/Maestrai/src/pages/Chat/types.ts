export type ComposerMode = 'chat' | 'file' | 'code';

export interface SourceItem {
  index: number;
  type: 'web' | 'document';
  title: string;
  subtitle: string;
}

export interface ChatMessageItem {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  sources?: SourceItem[];
  stepsLabel?: string;
  versionIndex?: number;
  versionTotal?: number;
}

export interface ConversationSummary {
  id: string;
  title: string;
  pinned?: boolean;
  project?: string;
}

export interface AdvancedSettingsState {
  temperature: string;
  maxTokens: string;
  topP: string;
  topK: string;
  repeatPenalty: string;
  stopSequences: string;
  systemPrompts: string[];
}
