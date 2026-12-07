import type { AdminProjectRow } from './types';

export const SAMPLE_ADMIN_PROJECTS: AdminProjectRow[] = [
  { id: '[id]', user: '[username]', name: '[project]', chats: '[N]', updated: '[time]', status: 'active' },
  { id: '[id-2]', user: '[username]', name: '[project]', chats: '[N]', updated: '[time]', status: 'active' },
  { id: '[id-3]', user: '[username-2]', name: 'Deleted Workspace', chats: '3', updated: '[time]', status: 'trash' },
];
