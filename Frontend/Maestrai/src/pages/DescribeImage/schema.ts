import { z } from 'zod';

export const imageDescriptionSchema = z.object({
  status: z.string(),
  user_id: z.string(),
  session_id: z.string(),
  vision_report: z.object({
    scene: z.string(),
    objects: z.array(z.string()),
    subjects_and_details: z.string(),
    colors_and_lighting: z.string(),
    visible_text: z.string(),
    summary: z.string(),
    tags: z.array(z.string()),
    search_query: z.string(),
  }),
  metrics_ms: z.object({ vision_ms: z.number() }),
});

export const createdConversationSchema = z.object({ id: z.string() });
export const createdMessageSchema = z.object({ id: z.string() });

export type ImageDescriptionApi = z.infer<typeof imageDescriptionSchema>;
