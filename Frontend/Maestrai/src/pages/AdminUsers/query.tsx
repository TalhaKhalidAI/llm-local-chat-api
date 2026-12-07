import type { AdminUserRow } from './types';

export const SAMPLE_ADMIN_USERS: AdminUserRow[] = [
  {
    id: '[id]',
    username: '[username]',
    email: '[email]',
    role: 'user',
    status: 'Active',
    assignedBadge: 'Assigned by admin (#1)',
  },
  {
    id: '[id-2]',
    username: '[username]',
    email: '[email]',
    role: 'user',
    status: 'Active',
    assignedBadge: 'Assigned by admin (#1)',
  },
  {
    id: '[id-3]',
    username: '[username]',
    email: '[email]',
    role: 'user',
    status: 'Disabled',
  },
  {
    id: '[id-4]',
    username: 'archived_user',
    email: 'archived@example.com',
    role: 'user',
    status: 'Deleted',
  },
];
