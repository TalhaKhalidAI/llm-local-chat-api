import React from 'react';
import { Navigate } from 'react-router-dom';
import { usePermissions } from '../store/authStore';

export type PermissionMode = 'all' | 'any';

export const PERMISSION_MAP: Record<string, { permissions: string[]; mode: PermissionMode }> = {
  'admin-overview': { permissions: ['admin.users.view'], mode: 'all' },
  'admin-users': { permissions: ['admin.users.view'], mode: 'all' },
  'admin-conversations': { permissions: ['admin.users.view'], mode: 'all' },
  'admin-projects': { permissions: ['admin.users.view'], mode: 'all' },
  'admin-usage': { permissions: ['admin.users.view'], mode: 'all' },
  'admin-models': { permissions: ['admin.models.view'], mode: 'all' },
  delegate: { permissions: ['refer.other_account.update', 'admin.users.view'], mode: 'any' },
};

export function withPermission<P extends object>(
  Component: React.ComponentType<P>,
  pageKey: string,
  fallbackPath = '/chat',
) {
  function PermissionWrapped(props: P) {
    const { hasAllPermissions, hasAnyPermission } = usePermissions();
    const requirement = PERMISSION_MAP[pageKey];
    const allowed = !requirement || (requirement.mode === 'all'
      ? hasAllPermissions(requirement.permissions)
      : hasAnyPermission(requirement.permissions));

    return allowed ? <Component {...props} /> : <Navigate to={fallbackPath} replace />;
  }

  PermissionWrapped.displayName = `withPermission(${Component.displayName || Component.name || pageKey})`;
  return PermissionWrapped;
}

export function usePermission(pageKey: string) {
  const { hasAllPermissions, hasAnyPermission } = usePermissions();
  const requirement = PERMISSION_MAP[pageKey];
  if (!requirement) return { allowed: true, missing: [], required: [] };
  const allowed = requirement.mode === 'all'
    ? hasAllPermissions(requirement.permissions)
    : hasAnyPermission(requirement.permissions);
  return {
    allowed,
    required: requirement.permissions,
    missing: allowed ? [] : requirement.permissions,
  };
}

export function PermissionGuard({
  children,
  pageKey,
  fallbackPath = '/chat',
}: {
  children: React.ReactNode;
  pageKey: string;
  fallbackPath?: string;
}) {
  const { allowed } = usePermission(pageKey);
  return allowed ? <>{children}</> : <Navigate to={fallbackPath} replace />;
}
