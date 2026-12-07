export interface AdminProjectRow {
  id: string;
  user: string;
  name: string;
  chats: string;
  updated: string;
  status: 'active' | 'trash';
}
