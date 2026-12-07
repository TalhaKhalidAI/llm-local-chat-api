export interface AdminUsageRow {
  id: string;
  user: string;
  model: string;
  conversation: string;
  prompt: string;
  completion: string;
  total: string;
  requestId: string;
}
