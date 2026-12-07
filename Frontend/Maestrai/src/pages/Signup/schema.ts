import { z } from 'zod';

const SPECIAL_CHARS_REGEX = /[!@#$%^&*()_+\-=[\]{}|;:,.<>?`~]/;

export const signupFormSchema = z
  .object({
    fullName: z
      .string()
      .trim()
      .max(100, 'Full name must be 100 characters or fewer')
      .optional()
      .default(''),
    username: z
      .string()
      .trim()
      .min(3, 'Username must be at least 3 characters')
      .max(50, 'Username must be 50 characters or fewer')
      .regex(/^[a-zA-Z0-9_]+$/, 'Username can only contain letters, numbers, and underscores'),
    email: z
      .string()
      .trim()
      .min(1, 'Email is required')
      .email('Please enter a valid email address'),
    password: z
      .string()
      .min(8, 'Password must be at least 8 characters')
      .max(100, 'Password must be 100 characters or fewer')
      .refine((v) => /[A-Z]/.test(v), 'Password must contain at least one uppercase letter')
      .refine((v) => /[a-z]/.test(v), 'Password must contain at least one lowercase letter')
      .refine((v) => /[0-9]/.test(v), 'Password must contain at least one digit')
      .refine((v) => SPECIAL_CHARS_REGEX.test(v), 'Password must contain at least one special character'),
    confirmPassword: z.string().min(1, 'Please confirm your password'),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  });

export type SignupFormValues = z.infer<typeof signupFormSchema>;

export interface SignupRequestPayload {
  username: string;
  email: string;
  password: string;
  full_name?: string | null;
}

export interface SignupApiResponse {
  id: number;
  username: string;
  email: string;
  full_name: string | null;
  user_role: string;
  is_active: boolean;
  disabled: boolean;
}

export interface SignupResult {
  user: SignupApiResponse;
  email: string;
  requiresEmailVerification: boolean;
}

export interface VerifyEmailOtpPayload {
  email: string;
  code: string;
}
