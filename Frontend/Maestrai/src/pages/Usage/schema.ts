import { z } from 'zod';

export const usageEntrySchema = z.object({
  id: z.number(),
  user_id: z.number(),
  conversation_id: z.string().nullable().optional(),
  message_id: z.string().nullable().optional(),
  model: z.string(),
  prompt_tokens: z.number(),
  completion_tokens: z.number(),
  total_tokens: z.number(),
  request_id: z.string(),
  created_at: z.string(),
});

export const usageListSchema = z.object({
  entries: z.array(usageEntrySchema),
  total: z.number(),
  skip: z.number(),
  limit: z.number(),
});

export const usageSummarySchema = z.object({
  user_id: z.number().nullable().optional(),
  total_requests: z.number(),
  prompt_tokens: z.number(),
  completion_tokens: z.number(),
  total_tokens: z.number(),
  by_model: z.array(z.object({
    model: z.string(),
    requests: z.number(),
    prompt_tokens: z.number(),
    completion_tokens: z.number(),
    total_tokens: z.number(),
  })),
});

export type UsageListApi = z.infer<typeof usageListSchema>;
export type UsageSummaryApi = z.infer<typeof usageSummarySchema>;
