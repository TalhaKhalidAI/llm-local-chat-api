import { z } from 'zod';

export const securityProfileSchema = z.object({
  id: z.number(),
  username: z.string(),
  email: z.string(),
  full_name: z.string().nullable().optional(),
  user_role: z.string().optional(),
});

export const mfaStatusSchema = z.object({
  mfa_enabled: z.boolean(),
  mfa_method: z.enum(['totp', 'email']).nullable(),
});

export const mfaEnrollmentSchema = z.object({
  method: z.enum(['totp', 'email']),
  secret: z.string().optional(),
  otpauth_uri: z.string().optional(),
  issuer: z.string().optional(),
  message: z.string().optional(),
  expires_in: z.number().optional(),
}).passthrough();

export const securityProfileFormSchema = z.object({
  fullName: z.string().trim().max(100),
  email: z.string().trim().email(),
});

export const changePasswordSchema = z.object({
  oldPassword: z.string().min(1, 'Current password is required'),
  newPassword: z.string()
    .min(8, 'Password must be at least 8 characters')
    .max(100, 'Password must be at most 100 characters')
    .refine((value) => /[A-Z]/.test(value), 'Password must contain an uppercase letter')
    .refine((value) => /[a-z]/.test(value), 'Password must contain a lowercase letter')
    .refine((value) => /[0-9]/.test(value), 'Password must contain a digit')
    .refine((value) => /[!@#$%^&*()_+\-=[\]{}|;:,.<>?`~]/.test(value), 'Password must contain a special character'),
});
