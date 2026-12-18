import { useMutation } from '@tanstack/react-query';
import { http } from '../../api/http/https';
import type { LoginSessionResult } from '../Login/schema';
import { fetchMyPermissions, sendLoginOtp } from '../Login/query';
import type { AdminLoginPayload } from './types';
import { loginApiResponseSchema, mfaStatusApiSchema } from '../Login/schema';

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

      const data = loginApiResponseSchema.parse(await http.post<unknown>(
        '/app/v1/users/login',
        {
          username: identifier,
          password: payload.password,
        },
        { params: { cookie_login: true } }
      ));

      const [mfaStatus, myPerms] = await Promise.all([
        http.get<unknown>('/app/v1/status', {
          headers: { Authorization: `Bearer ${data.access_token}` },
        }).then((response) => mfaStatusApiSchema.parse(response)),
        fetchMyPermissions(data.access_token),
      ]);

      const permissions = myPerms.permissions;
      const referredAccountIds = myPerms.referred_account_ids;
      const isAdmin = myPerms.is_admin;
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
        await sendLoginOtp(data.access_token);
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
