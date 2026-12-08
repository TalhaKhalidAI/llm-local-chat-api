import { z } from 'zod';

export const adminConversationSchema = z.object({
  id: z.string(),
  user_id: z.number(),
  project_id: z.string().nullable().optional(),
  title: z.string(),
  default_model: z.string(),
  summary: z.string().nullable().optional(),
  is_pinned: z.boolean().default(false),
  is_archived: z.boolean().default(false),
  is_deleted: z.boolean().default(false),
  deleted_at: z.string().nullable().optional(),
  created_at: z.string(),
  updated_at: z.string(),
  message_count: z.number().default(0),
});

export const adminConversationListSchema = z.object({
  conversations: z.array(adminConversationSchema),
  total: z.number(),
  skip: z.number(),
  limit: z.number(),
});

export const conversationMessagesSchema = z.object({
  messages: z.array(z.object({
    id: z.string(),
    role: z.string(),
    content: z.string().nullable().optional(),
    created_at: z.string().optional(),
    tool_calls: z.array(z.unknown()).default([]),
    citations: z.array(z.unknown()).default([]),
  })),
  total: z.number(),
});
