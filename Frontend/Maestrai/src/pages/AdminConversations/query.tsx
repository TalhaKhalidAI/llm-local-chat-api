import type { AdminConversationRow } from './types';

export const SAMPLE_ADMIN_CONVS: AdminConversationRow[] = [
  {
    id: 'ac1',
    user: '[username]',
    title: 'Hybrid RAG explained',
    project: '[project]',
    msgs: '[N]',
    updated: '[time]',
    previewPrompt: 'Explain hybrid RAG.',
    previewReply: 'Hybrid RAG combines…',
    previewSteps: 'Steps: web_search, db_lookup',
  },
  {
    id: 'ac2',
    user: '[username]',
    title: '[title]',
    project: 'none',
    msgs: '[N]',
    updated: '[time]',
    previewPrompt: 'Summarize contract risks.',
    previewReply: 'Key clauses identified…',
    previewSteps: 'Steps: search_document',
  },
];
