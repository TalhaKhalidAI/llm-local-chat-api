import { useMutation } from '@tanstack/react-query';
import { http } from '../../api/http/https';
import {
  signupFormSchema,
  signupResponseSchema,
  otpSendResponseSchema,
  type SignupFormValues,
  type SignupRequestPayload,
  type SignupResult,
  type VerifyEmailOtpPayload,
} from './schema';
import { getReadableError } from '../Login/query';

const SIGNUP_ENDPOINT = '/app/v1/users/signup';
const SEND_EMAIL_OTP_ENDPOINT = '/app/v1/email_otp/send';
const VERIFY_EMAIL_OTP_ENDPOINT = '/app/v1/email_otp/verify';

export function validateSignupForm(values: SignupFormValues) {
  return signupFormSchema.safeParse(values);
}

async function registerUser(values: SignupFormValues): Promise<SignupResult> {
  const parsed = signupFormSchema.parse(values);

  const payload: SignupRequestPayload = {
    username: parsed.username,
    email: parsed.email,
    password: parsed.password,
    full_name: parsed.fullName ? parsed.fullName : null,
  };

  const signupResponse = signupResponseSchema.parse(await http.post<unknown>(SIGNUP_ENDPOINT, payload));

  let emailVerificationError: string | undefined;
  try {
    otpSendResponseSchema.parse(await http.post<unknown>(SEND_EMAIL_OTP_ENDPOINT, {
      email: signupResponse.user.email,
      purpose: 'verification',
    }));
  } catch (error) {
    emailVerificationError = getReadableError(error, 'Account created, but the verification email could not be sent.');
  }

  return {
    user: signupResponse.user,
    email: signupResponse.user.email,
    requiresEmailVerification: !emailVerificationError,
    ...(emailVerificationError ? { emailVerificationError } : {}),
  };
}

export function useSignupMutation(onSuccess?: (result: SignupResult) => void) {
  return useMutation<SignupResult, unknown, SignupFormValues>({
    mutationFn: registerUser,
    onSuccess: (data) => {
      onSuccess?.(data);
    },
  });
}

export function useVerifyEmailOtpMutation(onSuccess?: () => void) {
  return useMutation<unknown, unknown, VerifyEmailOtpPayload>({
    mutationFn: async ({ email, code }) => {
      const normalizedCode = code.trim();
      if (normalizedCode.length !== 6) {
        throw {
          status: 422,
          message: 'Verification code must be 6 characters.',
          code: 'VALIDATION_ERROR',
        };
      }

      return http.post(VERIFY_EMAIL_OTP_ENDPOINT, {
        email,
        code: normalizedCode,
        purpose: 'verification',
      });
    },
    onSuccess: () => {
      onSuccess?.();
    },
  });
}

export function useResendVerificationOtpMutation() {
  return useMutation<unknown, unknown, string>({
    mutationFn: async (email: string) =>
      http.post(SEND_EMAIL_OTP_ENDPOINT, {
        email,
        purpose: 'verification',
      }),
  });
}
