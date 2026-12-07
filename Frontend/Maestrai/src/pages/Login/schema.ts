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