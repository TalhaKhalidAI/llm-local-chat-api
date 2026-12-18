export type ComposerMode = 'chat' | 'file' | 'code';

export interface SourceItem {
  index: number;
  type: 'web' | 'document' | 'image' | 'code';
  title: string;
  subtitle: string;
}

export interface ChatMessageItem {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  designArtifact?: {
    kind: string;
    breakpoint: string;
    markup: string;
    libraries?: string[];
  };
  sources?: SourceItem[];
  stepsLabel?: string;
  versionIndex?: number;
  versionTotal?: number;
  userFeedback?: number | null;
  parentMessageId?: string | null;
}

export interface ConversationSummary {
  id: string;
  title: string;
  pinned?: boolean;
  project?: string;
  archived?: boolean;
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
