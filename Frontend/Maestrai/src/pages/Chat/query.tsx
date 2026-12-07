import type { AdvancedSettingsState, ChatMessageItem, ConversationSummary, SourceItem } from './types';

export const INITIAL_CONVERSATIONS: ConversationSummary[] = [
  { id: 'c1', title: 'Hybrid RAG explained', pinned: true, project: 'VeriFlow Backend' },
  { id: 'c2', title: 'FastAPI architecture', project: 'VeriFlow Backend' },
  { id: 'c3', title: 'Contract review', project: 'Contracts' },
];

export const INITIAL_SOURCES: SourceItem[] = [
  { index: 1, type: 'web', title: 'FastAPI Docs', subtitle: 'fastapi.tiangolo.com' },
  { index: 2, type: 'document', title: 'notes.pdf', subtitle: 'Snippet…' },
];

export const INITIAL_MESSAGES: ChatMessageItem[] = [
  {
    id: 'm1',
    role: 'user',
    content: 'Explain hybrid RAG.',
  },
  {
    id: 'm2',
    role: 'assistant',
    content: '[Assistant answer with source markers]',
    sources: INITIAL_SOURCES,
    stepsLabel: 'Steps (2): web_search [N] ms, db_lookup [N] ms',
    versionIndex: 1,
    versionTotal: 3,
  },
];

export const DEFAULT_ADVANCED_SETTINGS: AdvancedSettingsState = {
  temperature: '0.4',
  maxTokens: '512',
  topP: '0.9',
  topK: '40',
  repeatPenalty: '1.1',
  stopSequences: '',
  systemPrompts: ['You are a helpful AI assistant.', 'Be concise.'],
};
