import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';

export type PermissionMap = Record<string, boolean>;

export const PERMISSIONS_STORAGE_KEY = 'user-permissions';

export interface AuthUser {
    id: string | number;
    email: string;
    username: string;
    name: string;
    full_name?: string | null;
    role?: string;
    user_role?: string;
    is_admin?: boolean;
    permissions?: PermissionMap;
    referred_account_ids?: number[];
    is_active?: boolean;
    disabled?: boolean;
    mfa_enabled?: boolean;
    mfa_method?: string | null;
}

interface PersistedPermissionsSnapshot {
    permissions: PermissionMap;
    referredAccountIds: number[];
    isAdmin: boolean;
    role: string;
}

function writePermissionsToLocalStorage(snapshot: PersistedPermissionsSnapshot) {
    try {
        localStorage.setItem(PERMISSIONS_STORAGE_KEY, JSON.stringify(snapshot));
    } catch {
        // Ignore storage quota or SSR errors
    }
}

function clearPermissionsFromLocalStorage() {
    try {
        localStorage.removeItem(PERMISSIONS_STORAGE_KEY);
    } catch {
        // Ignore storage errors
    }
}

function resolveIsAdmin(user?: AuthUser | null, explicitIsAdmin?: boolean): boolean {
    if (typeof explicitIsAdmin === 'boolean') return explicitIsAdmin;
    const role = (user?.user_role || user?.role || '').toLowerCase();
    return Boolean(user?.is_admin || role === 'admin');
}

export function evaluatePermission(
    perm: string,
    permissions: PermissionMap,
    isAdmin: boolean,
): boolean {
    if (isAdmin) return true;
    if (!perm) return false;
    if (perm === 'admin.users.promote') {
        return Boolean(permissions[perm]);
    }
    if (perm.startsWith('admin.')) {
        return Boolean(permissions['admin.users.promote'] && permissions[perm]);
    }
    return Boolean(permissions[perm]);
}

interface AuthState {
    token: string | null;
    refreshToken: string | null;
    user: AuthUser | null;
    permissions: PermissionMap;
    referredAccountIds: number[];
    isAdmin: boolean;
    isAuthenticated: boolean;
    setAuth: (token: string, refreshToken: string, user: AuthUser) => void;
    setUser: (user: AuthUser) => void;
    setPermissions: (
        permissions: PermissionMap,
        referredAccountIds?: number[],
        isAdmin?: boolean,
        role?: string,
    ) => void;
    logout: () => void;
}

export const useAuthStore = create<AuthState>()(
    persist(
        (set) => ({
            token: null,
            refreshToken: null,
            user: null,
            permissions: {},
            referredAccountIds: [],
            isAdmin: false,
            isAuthenticated: false,
            setAuth: (token, refreshToken, user) => {
                const permissions = user.permissions || {};
                const referredAccountIds = user.referred_account_ids || [];
                const isAdmin = resolveIsAdmin(user);
                const role = user.user_role || user.role || 'user';
                const normalizedUser: AuthUser = {
                    ...user,
                    is_admin: isAdmin,
                    permissions,
                    referred_account_ids: referredAccountIds,
                };
                writePermissionsToLocalStorage({ permissions, referredAccountIds, isAdmin, role });
                set({
                    token,
                    refreshToken,
                    user: normalizedUser,
                    permissions,
                    referredAccountIds,
                    isAdmin,
                    isAuthenticated: true,
                });
            },
            setUser: (user) =>
                set((state) => {
                    const permissions = user.permissions ?? state.permissions ?? {};
                    const referredAccountIds = user.referred_account_ids ?? state.referredAccountIds ?? [];
                    const isAdmin = resolveIsAdmin(user, user.is_admin ?? state.isAdmin);
                    const role = user.user_role || user.role || 'user';
                    const normalizedUser: AuthUser = {
                        ...user,
                        is_admin: isAdmin,
                        permissions,
                        referred_account_ids: referredAccountIds,
                    };
                    writePermissionsToLocalStorage({ permissions, referredAccountIds, isAdmin, role });
                    return {
                        user: normalizedUser,
                        permissions,
                        referredAccountIds,
                        isAdmin,
                        isAuthenticated: true,
                    };
                }),
            setPermissions: (permissions, referredAccountIds, isAdmin, role) =>
                set((state) => {
                    const nextPermissions = permissions || {};
                    const nextReferred = referredAccountIds ?? state.referredAccountIds ?? [];
                    const nextIsAdmin = resolveIsAdmin(state.user, isAdmin);
                    const nextRole = role || state.user?.user_role || state.user?.role || 'user';
                    writePermissionsToLocalStorage({
                        permissions: nextPermissions,
                        referredAccountIds: nextReferred,
                        isAdmin: nextIsAdmin,
                        role: nextRole,
                    });
                    return {
                        permissions: nextPermissions,
                        referredAccountIds: nextReferred,
                        isAdmin: nextIsAdmin,
                        user: state.user
                            ? {
                                  ...state.user,
                                  role: nextRole,
                                  user_role: nextRole,
                                  is_admin: nextIsAdmin,
                                  permissions: nextPermissions,
                                  referred_account_ids: nextReferred,
                              }
                            : null,
                    };
                }),
            logout: () => {
                clearPermissionsFromLocalStorage();
                set({
                    token: null,
                    refreshToken: null,
                    user: null,
                    permissions: {},
                    referredAccountIds: [],
                    isAdmin: false,
                    isAuthenticated: false,
                });
            },
        }),
        {
            name: 'auth-storage',
            storage: createJSONStorage(() => localStorage),
        }
    )
);

/** Non-hook global permission check (usable outside React components). */
export function hasPermission(perm: string): boolean {
    const state = useAuthStore.getState();
    const isAdmin = resolveIsAdmin(state.user, state.isAdmin);
    return evaluatePermission(perm, state.permissions || state.user?.permissions || {}, isAdmin);
}

export function hasAnyPermission(perms: string[]): boolean {
    if (!perms.length) return true;
    return perms.some((p) => hasPermission(p));
}

export function hasAllPermissions(perms: string[]): boolean {
    if (!perms.length) return true;
    return perms.every((p) => hasPermission(p));
}

/** Reactive global hook for reading & checking permissions in any component. */
export function usePermissions() {
    const permissions = useAuthStore((s) => s.permissions);
    const referredAccountIds = useAuthStore((s) => s.referredAccountIds);
    const user = useAuthStore((s) => s.user);
    const isAdminFlag = useAuthStore((s) => s.isAdmin);
    const isAdmin = resolveIsAdmin(user, isAdminFlag);
    const role = user?.user_role || user?.role || 'user';

    return {
        permissions,
        referredAccountIds,
        isAdmin,
        role,
        hasPermission: (perm: string) => evaluatePermission(perm, permissions, isAdmin),
        hasAnyPermission: (perms: string[]) =>
            perms.length === 0 || perms.some((p) => evaluatePermission(p, permissions, isAdmin)),
        hasAllPermissions: (perms: string[]) =>
            perms.length === 0 || perms.every((p) => evaluatePermission(p, permissions, isAdmin)),
    };
}
