import { z } from 'zod';

export const messageDetailsSchema = z.object({
  id: z.string(),
  conversation_id: z.string(),
  role: z.string(),
  content: z.string(),
  model_used: z.string().nullable().optional(),
  status: z.string(),
  finish_reason: z.string().nullable().optional(),
  prompt_tokens: z.number().default(0),
  completion_tokens: z.number().default(0),
  latency_ms: z.number().nullable().optional(),
  tool_calls: z.array(z.object({
    id: z.string(),
    step_index: z.number(),
    tool_name: z.string(),
    arguments: z.record(z.string(), z.unknown()),
    observation: z.string().nullable().optional(),
    status: z.string(),
    duration_ms: z.number().nullable().optional(),
  })).default([]),
  citations: z.array(z.object({
    id: z.string(),
    citation_index: z.number(),
    source_type: z.string(),
    title: z.string(),
    url_or_path: z.string(),
    snippet: z.string().nullable().optional(),
  })).default([]),
});

export type MessageDetailsApi = z.infer<typeof messageDetailsSchema>;
