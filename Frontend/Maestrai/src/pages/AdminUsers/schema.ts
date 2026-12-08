import { z } from 'zod';

export const adminUserSchema = z.object({
  id: z.number(),
  username: z.string(),
  email: z.string(),
  full_name: z.string().nullable().optional(),
  user_role: z.string().default('user'),
  is_active: z.boolean().default(true),
  disabled: z.boolean().default(false),
});

export const adminUserListSchema = z.object({
  users: z.array(adminUserSchema),
  total: z.number(),
  skip: z.number(),
  limit: z.number(),
});

export const assignedPermissionsSchema = z.object({
  user_id: z.number(),
  user_email: z.string(),
  user_name: z.string(),
  role: z.string().optional(),
  permissions: z.record(z.string(), z.boolean()),
  referred_account_ids: z.array(z.number()),
});

export const permissionCatalogSchema = z.object({
  total: z.number(),
  permissions: z.array(z.object({
    name: z.string(),
    value: z.string(),
    category: z.string(),
    requires_promote: z.boolean(),
  })),
});

export const tempTokenSchema = z.object({
  temp_token: z.string(),
  token_type: z.string(),
  expires_in_minutes: z.number(),
  user_id: z.number(),
  username: z.string(),
});

export const resetPasswordSchema = z.string()
  .min(8, 'Password must be at least 8 characters')
  .max(100, 'Password must be at most 100 characters')
  .refine((value) => /[A-Z]/.test(value), 'Password must contain an uppercase letter')
  .refine((value) => /[a-z]/.test(value), 'Password must contain a lowercase letter')
  .refine((value) => /[0-9]/.test(value), 'Password must contain a digit')
  .refine((value) => /[!@#$%^&*()_+\-=[\]{}|;:,.<>?`~]/.test(value), 'Password must contain a special character');
