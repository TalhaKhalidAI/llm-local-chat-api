import { z } from 'zod';

const trashedResourceSchema = z.object({
  id: z.string(),
  title: z.string().optional(),
  name: z.string().optional(),
  project_id: z.string().nullable().optional(),
  deleted_at: z.string().nullable().optional(),
  is_deleted: z.boolean().optional(),
});

export const deletedProjectsSchema = z.object({
  projects: z.array(trashedResourceSchema),
});

export const deletedConversationsSchema = z.object({
  conversations: z.array(trashedResourceSchema),
});

export type TrashedResource = z.infer<typeof trashedResourceSchema>;
