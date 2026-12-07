export interface AdminUserRow {
  id: string;
  username: string;
  email: string;
  role: string;
  status: 'Active' | 'Disabled' | 'Deleted';
  assignedBadge?: string;
}
