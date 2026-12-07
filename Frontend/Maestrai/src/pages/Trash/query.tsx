import type { TrashItemRow } from './types';

export const SAMPLE_TRASH_ITEMS: TrashItemRow[] = [
  { id: 't1', title: '[title]', project: '[project]', deleted: '[time]', kind: 'conversations' },
  { id: 't2', title: '[title]', project: 'none', deleted: '[time]', kind: 'conversations' },
  { id: 't3', title: 'Archived API Spec', project: 'VeriFlow Backend', deleted: '[time]', kind: 'projects' },
];
