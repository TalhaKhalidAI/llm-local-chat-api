import { z } from 'zod';

const memoryEntrySchema = z.object({
  id: z.string(),
  document: z.string().default(''),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const memoryListSchema = z.object({
  collection: z.string(),
  total: z.number(),
  items: z.array(memoryEntrySchema),
});

export const memorySearchSchema = z.object({
  query: z.string(),
  collection: z.string(),
  count: z.number(),
  results: z.array(memoryEntrySchema.extend({ distance: z.number().optional() })),
});

export type MemoryEntryApi = z.infer<typeof memoryEntrySchema>;
