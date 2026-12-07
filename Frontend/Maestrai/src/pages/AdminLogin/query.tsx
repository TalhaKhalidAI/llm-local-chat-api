import { useMutation } from '@tanstack/react-query';
import { http } from '../../api/http/https';
import type { LoginApiResponse, LoginSessionResult, MfaStatusResponse } from '../Login/schema';
import { fetchMyPermissions, sendLoginOtp } from '../Login/query';
import type { AdminLoginPayload } from './types';

export function useAdminLoginMutation(onSuccess?: (data: LoginSessionResult) => void) {
  return useMutation<LoginSessionResult, unknown, AdminLoginPayload>({
    mutationFn: async (payload: AdminLoginPayload) => {
      const identifier = payload.identifier.trim();
      if (!identifier || !payload.password) {
        throw {
          status: 422,
          message: 'Username/email and password are required.',
          code: 'VALIDATION_ERROR',
        };
      }

      const data = await http.post<LoginApiResponse>(
        '/app/v1/users/login',
        {
          username: identifier,
          password: payload.password,
        },
        { params: { cookie_login: true } }
      );

      let mfaStatus: MfaStatusResponse = { mfa_enabled: false, mfa_method: null };
      let myPerms: Awaited<ReturnType<typeof fetchMyPermissions>> = null;
      try {
        [mfaStatus, myPerms] = await Promise.all([
          http.get<MfaStatusResponse>('/app/v1/status', {
            headers: { Authorization: `Bearer ${data.access_token}` },
          }),
          fetchMyPermissions(data.access_token),
        ]);
      } catch {
        mfaStatus = { mfa_enabled: false, mfa_method: null };
        myPerms = await fetchMyPermissions(data.access_token);
      }

      const permissions = myPerms?.permissions ?? data.user.permissions ?? {};
      const referredAccountIds = myPerms?.referred_account_ids ?? data.user.referred_account_ids ?? [];
      const isAdmin = Boolean(
        myPerms?.is_admin ?? data.user.is_admin ?? data.user.user_role?.toLowerCase() === 'admin'
      );
      const hasPromotedAdminAccess = Boolean(permissions['admin.users.promote']);

      if (!isAdmin && !hasPromotedAdminAccess) {
        throw {
          status: 403,
          message: 'Admin privileges or promoted console access are required to sign in here.',
          code: 'FORBIDDEN',
        };
      }

      const mfaEnabled = Boolean(mfaStatus.mfa_enabled ?? data.user.mfa_enabled);
      const mfaMethod = mfaStatus.mfa_method ?? data.user.mfa_method ?? null;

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
    },
    onSuccess,
  });
}
