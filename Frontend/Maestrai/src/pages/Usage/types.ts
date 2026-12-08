export interface UsageEntryRow {
  id: string;
  model: string;
  when: string;
  conversation: string;
  prompt: string;
  completion: string;
  requestId: string;
}

export interface UsageSummary {
  requests: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}
