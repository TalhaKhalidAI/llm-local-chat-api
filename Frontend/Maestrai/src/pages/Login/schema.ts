import { z } from 'zod';

export const loginFormSchema = z.object({
  identifier: z
    .string()
    .trim()
    .min(1, 'Username or email is required'),
  password: z
    .string()
    .min(1, 'Password is required'),
  keepSignedIn: z.boolean().default(false),
  twoStepCode: z
    .string()
    .trim()
    .optional()
    .refine((val) => !val || val.length === 6, {
      message: 'Two-step code must be 6 characters',
    }),
});

export const loginApiResponseSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().nullable().optional(),
  expires_in: z.number().optional(),
  token_type: z.string().default('bearer'),
  user: z.object({
    id: z.number(),
    username: z.string(),
    email: z.string(),
    full_name: z.string().nullable().default(null),
    user_role: z.string(),
    is_admin: z.boolean().optional(),
    is_active: z.boolean().default(true),
    disabled: z.boolean().default(false),
    permissions: z.record(z.string(), z.boolean()).optional(),
    referred_account_ids: z.array(z.number()).optional(),
    mfa_enabled: z.boolean().optional(),
    mfa_method: z.string().nullable().optional(),
  }),
});

export const userPermissionsApiSchema = z.object({
  user_id: z.number(),
  role: z.string(),
  is_admin: z.boolean(),
  permissions: z.record(z.string(), z.boolean()),
  referred_account_ids: z.array(z.number()),
});

export const mfaStatusApiSchema = z.object({
  mfa_enabled: z.boolean(),
  mfa_method: z.string().nullable(),
});

export type LoginFormValues = z.infer<typeof loginFormSchema>;

export interface LoginRequestPayload {
  username: string;
  password: string;
}

export interface LoginUser {
  id: number;
  username: string;
  email: string;
  full_name: string | null;
  user_role: string;
  is_admin?: boolean;
  is_active: boolean;
  disabled: boolean;
  permissions?: Record<string, boolean>;
  referred_account_ids?: number[];
  mfa_enabled?: boolean;
  mfa_method?: string | null;
}

export interface UserPermissionsApiResponse {
  user_id: number;
  role: string;
  is_admin: boolean;
  permissions: Record<string, boolean>;
  referred_account_ids: number[];
}

export interface LoginApiResponse {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  token_type: string;
  user: LoginUser;
}

export interface MfaStatusResponse {
  mfa_enabled: boolean;
  mfa_method: 'totp' | 'email' | string | null;
}

export interface LoginSessionResult {
  token: string;
  refreshToken: string;
  expiresIn: number;
  tokenType: string;
  user: LoginUser;
  permissions: Record<string, boolean>;
  referredAccountIds: number[];
  isAdmin: boolean;
  mfaEnabled: boolean;
  mfaMethod: 'totp' | 'email' | string | null;
}

export interface VerifyTwoStepPayload {
  code: string;
  email: string;
  token: string;
  mfaMethod?: 'totp' | 'email' | string | null;
}