export interface AgentStepRow {
  id: string;
  step: number;
  tool: string;
  status: string;
  duration: string;
  argumentsText: string;
  observationText: string;
}

export interface SourceDetailRow {
  id: string;
  num: number;
  type: 'web' | 'document';
  title: string;
  urlOrPath: string;
}
