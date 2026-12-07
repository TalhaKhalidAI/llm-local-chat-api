import type { AgentStepRow, SourceDetailRow } from './types';

export const SAMPLE_AGENT_STEPS: AgentStepRow[] = [
  {
    id: 'step-1',
    step: 1,
    tool: 'web_search',
    status: 'SUCCESS',
    duration: '[N] ms',
    argumentsText: '{ query: [text] }',
    observationText: '[result text]',
  },
  {
    id: 'step-2',
    step: 2,
    tool: 'db_lookup',
    status: 'SUCCESS',
    duration: '[N] ms',
    argumentsText: '{ query: [text] }',
    observationText: '[result text]',
  },
];

export const SAMPLE_SOURCES: SourceDetailRow[] = [
  {
    id: 'src-1',
    num: 1,
    type: 'web',
    title: '[title]',
    urlOrPath: '[url]',
  },
  {
    id: 'src-2',
    num: 2,
    type: 'document',
    title: '[title]',
    urlOrPath: '[path]',
  },
];
