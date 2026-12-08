export interface AdminUserRow {
  id: string;
  userId: number;
  username: string;
  email: string;
  role: string;
  status: 'Active' | 'Disabled' | 'Deleted';
  assignedBadge?: string;
}
