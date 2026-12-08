import { z } from 'zod';
import { adminUserListSchema } from '../AdminUsers/schema';
import { usageListSchema, usageSummarySchema } from '../Usage/schema';

export const dashboardSchema = z.object({
  usage: usageListSchema,
  summary: usageSummarySchema,
  users: adminUserListSchema,
  deletedUsers: adminUserListSchema,
  conversations: z.object({ conversations: z.array(z.object({ id: z.string() })), total: z.number() }),
});
