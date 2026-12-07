import { useMutation } from '@tanstack/react-query';
import { http } from '../../api/http/https';
import { useAuthStore } from '../../store/authStore';
import {
  loginFormSchema,
  type LoginApiResponse,
  type LoginFormValues,
  type LoginRequestPayload,
  type LoginSessionResult,
  type MfaStatusResponse,
  type UserPermissionsApiResponse,
  type VerifyTwoStepPayload,
} from './schema';

const LOGIN_ENDPOINT = '/app/v1/users/login';
const MY_PERMISSIONS_ENDPOINT = '/app/v1/users/me/permissions';
const MFA_STATUS_ENDPOINT = '/app/v1/status';
const SEND_LOGIN_OTP_ENDPOINT = '/app/v1/send_genaric_otp';
const VERIFY_EMAIL_OTP_ENDPOINT = '/app/v1/email_otp/verify';

export function getReadableError(err: unknown, fallback: string): string {
  if (typeof err === 'object' && err !== null && 'message' in err) {
    const msg = (err as { message?: unknown }).message;
    if (typeof msg === 'string' && msg.trim()) return msg;
  }
  return fallback;
}

export function validateLoginForm(values: LoginFormValues) {
  return loginFormSchema.safeParse(values);
}

async function fetchMfaStatus(token: string): Promise<MfaStatusResponse> {
  try {
    return await http.get<MfaStatusResponse>(MFA_STATUS_ENDPOINT, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
  } catch {
    return { mfa_enabled: false, mfa_method: null };
  }
}

export async function fetchMyPermissions(token?: string | null): Promise<UserPermissionsApiResponse | null> {
  try {
    return await http.get<UserPermissionsApiResponse>(
      MY_PERMISSIONS_ENDPOINT,
      token
        ? {
            headers: {
              Authorization: `Bearer ${token}`,
            },
          }
        : undefined
    );
  } catch {
    return null;
  }
}

export async function syncUserPermissions(token?: string | null): Promise<void> {
  const data = await fetchMyPermissions(token);
  if (!data) return;
  useAuthStore
    .getState()
    .setPermissions(
      data.permissions || {},
      data.referred_account_ids || [],
      Boolean(data.is_admin),
      data.role
    );
}

export async function sendLoginOtp(token: string): Promise<void> {
  await http.post(
    SEND_LOGIN_OTP_ENDPOINT,
    undefined,
    {
      params: { purpose: 'login_2fa' },
      headers: {
        Authorization: `Bearer ${token}`,
      },
    }
  );
}

async function loginWithCookie(values: LoginFormValues): Promise<LoginSessionResult> {
  const parsed = loginFormSchema.parse(values);

  const payload: LoginRequestPayload = {
    username: parsed.identifier,
    password: parsed.password,
  };

  const data = await http.post<LoginApiResponse>(
    LOGIN_ENDPOINT,
    payload,
    {
      params: {
        cookie_login: true,
      },
    }
  );

  const [mfaStatus, myPerms] = await Promise.all([
    fetchMfaStatus(data.access_token),
    fetchMyPermissions(data.access_token),
  ]);

  const mfaEnabled = Boolean(mfaStatus.mfa_enabled ?? data.user.mfa_enabled);
  const mfaMethod = mfaStatus.mfa_method ?? data.user.mfa_method ?? null;
  const permissions = myPerms?.permissions ?? data.user.permissions ?? {};
  const referredAccountIds = myPerms?.referred_account_ids ?? data.user.referred_account_ids ?? [];
  const isAdmin = Boolean(
    myPerms?.is_admin ?? data.user.is_admin ?? data.user.user_role?.toLowerCase() === 'admin'
  );

  if (mfaEnabled && mfaMethod === 'email') {
    await sendLoginOtp(data.access_token).catch(() => {});
  }

  return {
    token: data.access_token,
    refreshToken: data.refresh_token ?? '',
    expiresIn: data.expires_in ?? 0,
    tokenType: data.token_type,
    user: {
      ...data.user,
      is_admin: isAdmin,
      permissions,
      referred_account_ids: referredAccountIds,
      mfa_enabled: mfaEnabled,
      mfa_method: mfaMethod,
    },
    permissions,
    referredAccountIds,
    isAdmin,
    mfaEnabled,
    mfaMethod,
  };
}

export function useLoginMutation(onSuccess?: (data: LoginSessionResult) => void) {
  return useMutation<LoginSessionResult, unknown, LoginFormValues>({
    mutationFn: loginWithCookie,
    onSuccess: (data) => {
      onSuccess?.(data);
    },
  });
}

export function useVerifyTwoStepMutation(onSuccess?: (data: unknown) => void) {
  return useMutation<unknown, unknown, VerifyTwoStepPayload>({
    mutationFn: async ({ code, email, mfaMethod }) => {
      const normalizedCode = code.trim();
      if (normalizedCode.length !== 6) {
        throw {
          status: 422,
          message: 'Two-step code must be 6 characters.',
          code: 'VALIDATION_ERROR',
        };
      }

      if (mfaMethod && mfaMethod !== 'email') {
        throw {
          status: 400,
          message: 'Authenticator app (TOTP) login verification endpoint is not configured on the server.',
          code: 'UNSUPPORTED_MFA_METHOD',
        };
      }

      return http.post(VERIFY_EMAIL_OTP_ENDPOINT, {
        email,
        code: normalizedCode,
        purpose: 'login_2fa',
      });
    },
    onSuccess: (data) => {
      onSuccess?.(data);
    },
  });
}

export function useResendTwoStepMutation() {
  return useMutation<void, unknown, string>({
    mutationFn: sendLoginOtp,
  });
}