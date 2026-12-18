import { z } from 'zod';

export const projectSchema = z.object({
  id: z.string(),
  user_id: z.number(),
  name: z.string(),
  custom_instructions: z.string().nullable().optional(),
  is_deleted: z.boolean().default(false),
  deleted_at: z.string().nullable().optional(),
  created_at: z.string(),
  updated_at: z.string(),
  conversation_count: z.number().default(0),
});

export const projectListSchema = z.object({
  projects: z.array(projectSchema),
  total: z.number(),
  skip: z.number(),
  limit: z.number(),
});

export type ProjectApi = z.infer<typeof projectSchema>;
export type ProjectListApi = z.infer<typeof projectListSchema>;
