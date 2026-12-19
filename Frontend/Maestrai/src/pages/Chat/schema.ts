import { z } from 'zod';

export const chatConversationSchema = z.object({
  id: z.string(),
  title: z.string(),
  project_id: z.string().nullable().optional(),
  is_pinned: z.boolean().default(false),
  is_archived: z.boolean().default(false),
  updated_at: z.string(),
});

export const chatConversationListSchema = z.object({
  conversations: z.array(chatConversationSchema),
  total: z.number(),
});

export const chatMessageSchema = z.object({
  id: z.string(),
  role: z.enum(['user', 'assistant', 'tool']),
  content: z.string().nullable().optional(),
  created_at: z.string().optional(),
  parent_message_id: z.string().nullable().optional(),
  citations: z.array(z.object({
    source_type: z.string().optional(),
    title: z.string().optional(),
    url: z.string().optional(),
    url_or_path: z.string().optional(),
    snippet: z.string().optional(),
  }).passthrough()).nullish().transform((items) => items ?? []),
  tool_calls: z.array(z.object({
    step_index: z.number().optional(),
    tool_name: z.string().optional(),
    duration_ms: z.number().optional(),
    observation: z.string().optional(),
  }).passthrough()).nullish().transform((items) => items ?? []),
  user_feedback: z.number().nullable().optional(),
});

export const chatMessageListSchema = z.object({
  messages: z.array(chatMessageSchema),
  total: z.number(),
});

export const chatCompletionSchema = z.object({
  conversation_id: z.string(),
  project_id: z.string().nullable().optional(),
  user_message_id: z.string(),
  assistant_message_id: z.string().nullable().optional(),
  choices: z.array(z.object({
    message: z.object({ content: z.string().nullable().optional() }),
    finish_reason: z.string().nullable().optional(),
  })).min(1),
  usage: z.object({
    prompt_tokens: z.number().default(0),
    completion_tokens: z.number().default(0),
    total_tokens: z.number().default(0),
  }).default({ prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 }),
  citations: z.array(z.object({
    source_type: z.string().optional(),
    title: z.string().optional(),
    url: z.string().optional(),
    url_or_path: z.string().optional(),
    snippet: z.string().optional(),
  }).passthrough()).nullable().optional(),
  agent_trace: z.array(z.object({
    step: z.number().optional(),
    tool: z.string().optional(),
    duration_ms: z.number().optional(),
  }).passthrough()).nullable().optional(),
});

export const chatStreamChunkSchema = z.object({
  conversation_id: z.string().optional(),
  project_id: z.string().nullable().optional(),
  user_message_id: z.string().optional(),
  choices: z.array(z.object({
    delta: z.object({ content: z.string().optional() }).optional(),
  }).passthrough()).optional(),
}).passthrough();

export const chatModelSchema = z.object({
  ready: z.boolean(),
  active_model: z.string().nullable(),
});

export const advancedSettingsSchema = z.object({
  temperature: z.coerce.number().min(0).max(2),
  maxTokens: z.coerce.number().int().min(1),
  topP: z.coerce.number().min(0).max(1),
  topK: z.coerce.number().int().min(0),
  repeatPenalty: z.coerce.number().min(0),
  stopSequences: z.string(),
  systemPrompts: z.array(z.string().trim().min(1)),
});
