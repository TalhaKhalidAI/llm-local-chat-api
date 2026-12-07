import type { ProjectRow } from './types';

export const INITIAL_PROJECTS: ProjectRow[] = [
  {
    id: 'p1',
    name: 'VeriFlow Backend',
    chats: '[N]',
    updated: '[time]',
    customInstructions: 'Always answer concisely with FastAPI examples.',
  },
  {
    id: 'p2',
    name: 'Contracts',
    chats: '[N]',
    updated: '[time]',
    customInstructions: 'Highlight risks, indemnity clauses, and payment terms.',
  },
];
