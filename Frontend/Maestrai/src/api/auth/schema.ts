import { z } from 'zod';

export const authProfileSchema = z.object({
  id: z.number(),
  username: z.string(),
  email: z.string(),
  full_name: z.string().nullable().optional(),
  user_role: z.string().default('user'),
  is_active: z.boolean().default(true),
  disabled: z.boolean().default(false),
});

export const authPermissionsSchema = z.object({
  user_id: z.number(),
  role: z.string(),
  is_admin: z.boolean(),
  permissions: z.record(z.string(), z.boolean()),
  referred_account_ids: z.array(z.number()),
});
