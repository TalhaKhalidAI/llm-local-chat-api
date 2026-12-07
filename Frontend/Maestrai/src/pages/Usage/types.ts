export interface UsageEntryRow {
  id: string;
  model: string;
  when: string;
  conversation: string;
  prompt: string;
  completion: string;
  requestId: string;
}
