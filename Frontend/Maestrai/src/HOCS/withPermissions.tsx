// src/HOCS/withPermission.tsx

import React, { useEffect, useState } from 'react';
import { useAppStore } from '@/store/AppStore';
import { useAuthStore } from '@/store/authStore';

// ─── Permission Types (mirroring Python backend) ────────────
export type PermissionMode = 'all' | 'any';

// ─── Permission mapping (page → required permissions) ──────
export const PERMISSION_MAP: Record<string, { permissions: string[]; mode: PermissionMode }> = {
  'dashboard': { permissions: [], mode: 'any' },
  'ohms_solver': { permissions: ['calc.basic'], mode: 'any' },
  'divider': { permissions: ['calc.basic'], mode: 'any' },
  'filter': { permissions: ['calc.basic'], mode: 'any' },
  'timer': { permissions: ['calc.basic'], mode: 'any' },
  'zener': { permissions: ['calc.basic'], mode: 'any' },
  'resonance': { permissions: ['calc.basic'], mode: 'any' },
  'kvl_solver': { permissions: ['calc.basic'], mode: 'any' },
  'unit_converter': { permissions: ['calc.conversion'], mode: 'any' },
  'bjt_common_emitter': { permissions: ['calc.bjt'], mode: 'any' },
  'bjt_common_base': { permissions: ['calc.bjt'], mode: 'any' },
  'bjt_common_collector': { permissions: ['calc.bjt'], mode: 'any' },
  'bjt_amplifiers': { permissions: ['calc.bjt'], mode: 'any' },
  'bjt': { permissions: ['calc.bjt'], mode: 'any' },
  'mosfet_common_source': { permissions: ['calc.mosfet'], mode: 'any' },
  'mosfet_common_drain': { permissions: ['calc.mosfet'], mode: 'any' },
  'mosfet_common_gate': { permissions: ['calc.mosfet'], mode: 'any' },
  'mosfet_amplifiers': { permissions: ['calc.mosfet'], mode: 'any' },
  'mosfet': { permissions: ['calc.mosfet'], mode: 'any' },
  'opamp_inverting': { permissions: ['calc.opamp'], mode: 'any' },
  'opamp_noninverting': { permissions: ['calc.opamp'], mode: 'any' },
  'opamp_summing': { permissions: ['calc.opamp'], mode: 'any' },
  'opamp_differential': { permissions: ['calc.opamp'], mode: 'any' },
  'opamp_integrator': { permissions: ['calc.opamp'], mode: 'any' },
  'opamp_differentiator': { permissions: ['calc.opamp'], mode: 'any' },
  'opamp_comparator': { permissions: ['calc.opamp'], mode: 'any' },
  'opamp_schmitt': { permissions: ['calc.opamp'], mode: 'any' },
  'opamp_amplifiers': { permissions: ['calc.opamp'], mode: 'any' },
  'opamp': { permissions: ['calc.opamp'], mode: 'any' },
  'voltage_ratio': { permissions: ['calc.transformer'], mode: 'any' },
  'current_ratio': { permissions: ['calc.transformer'], mode: 'any' },
  'impedance': { permissions: ['calc.transformer'], mode: 'any' },
  'power': { permissions: ['calc.transformer'], mode: 'any' },
  'wire_size': { permissions: ['calc.transformer'], mode: 'any' },
  'turns_calculation': { permissions: ['calc.transformer'], mode: 'any' },
  'transformer_design': { permissions: ['calc.transformer'], mode: 'any' },
  'flyback_design': { permissions: ['calc.transformer'], mode: 'any' },
  'forward_design': { permissions: ['calc.transformer'], mode: 'any' },
  'half_bridge_design': { permissions: ['calc.transformer'], mode: 'any' },
  'push_pull_design': { permissions: ['calc.transformer'], mode: 'any' },
  'topology_selector': { permissions: ['calc.transformer'], mode: 'any' },
  'transformers': { permissions: ['calc.transformer'], mode: 'any' },
  'battery': { permissions: ['calc.battery'], mode: 'any' },
  'solar': { permissions: ['calc.solar'], mode: 'any' },
  'toroid_inductor': { permissions: ['calc.toroid'], mode: 'any' },
  'rf_antenna': { permissions: ['calc.rf'], mode: 'any' },
  'oscillators': { permissions: ['calc.rf'], mode: 'any' },
  'ac_reactance': { permissions: ['calc.rf'], mode: 'any' },
  'resistor_network': { permissions: ['calc.basic'], mode: 'any' },
  'timer_inv': { permissions: ['calc.basic'], mode: 'any' },
  'rectifier': { permissions: ['calc.power'], mode: 'any' },
  'impedance_solver': { permissions: ['calc.basic'], mode: 'any' },
  'favorites': { permissions: [], mode: 'any' },
  'history': { permissions: [], mode: 'any' },
  'solid_state_amplifiers': {
    permissions: ['calc.bjt', 'calc.mosfet', 'calc.opamp'],
    mode: 'any'
  },
};

// ─── Python-style permission check ──────────────────────────
const checkPermission = (
  userPermissions: Record<string, boolean>,
  requiredPermissions: string[],
  mode: PermissionMode,
  userRole?: string,
  userRoleFromAPI?: string
): { allowed: boolean; missing?: string[]; required?: string[] } => {
  const isAdmin = userRole === 'admin' || userRoleFromAPI === 'admin';
  if (isAdmin) return { allowed: true };

  if (!requiredPermissions || requiredPermissions.length === 0) return { allowed: true };

  if (!userPermissions || Object.keys(userPermissions).length === 0) {
    return { allowed: false, required: requiredPermissions, missing: requiredPermissions };
  }

  if (mode === 'all') {
    const missing = requiredPermissions.filter(p => !userPermissions[p]);
    if (missing.length > 0) {
      return { allowed: false, missing, required: requiredPermissions };
    }
    return { allowed: true };
  }

  if (mode === 'any') {
    const hasAny = requiredPermissions.some(p => userPermissions[p] === true);
    if (!hasAny) {
      return { allowed: false, required: requiredPermissions };
    }
    return { allowed: true };
  }

  return { allowed: false };
};

// ─── ✅ FIXED: Permission HOC - No useNavigate() ─────────────
export function withPermission(
  Component: React.ComponentType<any>,
  pageKey: string,
  fallbackPath: string = '/dashboard'
) {
  return function WrappedComponent(props: any) {
    const [isChecking, setIsChecking] = useState(true);
    const [isAllowed, setIsAllowed] = useState(false);
    const { user } = useAuthStore();
    const permissions = user?.permissions || {};

    const requirement = PERMISSION_MAP[pageKey];

    useEffect(() => {
      const { allowed, missing, required } = checkPermission(
        permissions,
        requirement?.permissions || [],
        requirement?.mode || 'any',
        user?.role,
        user?.user_role
      );

      console.log(`🔍 [withPermission] ${pageKey}: allowed=${allowed}`);

      if (!allowed) {
        if (missing && missing.length > 0) {
          console.warn(`🔒 Missing permissions: ${missing.join(', ')}`);
        } else if (required && required.length > 0) {
          console.warn(`🔒 Need at least one of: ${required.join(', ')}`);
        }
        // ✅ Use window.location instead of useNavigate
        window.location.href = fallbackPath;
        return;
      }

      setIsAllowed(true);
      setIsChecking(false);
    }, [permissions, user, pageKey, fallbackPath]);

    if (isChecking) return null;
    if (!isAllowed) return null;

    return <Component {...props} />;
  };
}

// ─── Hook version for manual checks ──────────────────────────
export function usePermission(pageKey: string) {
  const user = useAuthStore((state) => state.user);
  const permissions = user?.permissions || {};
  const requirement = PERMISSION_MAP[pageKey];

  if (!requirement) {
    return { allowed: true, missing: [], required: [] };
  }

  return checkPermission(
    permissions,
    requirement.permissions,
    requirement.mode,
    user?.role,
    user?.user_role
  );
}

// ─── Component version for inline usage ──────────────────────
export function PermissionGuard({
  children,
  pageKey,
  fallbackPath = '/dashboard'
}: {
  children: React.ReactNode;
  pageKey: string;
  fallbackPath?: string;
}) {
  const { allowed } = usePermission(pageKey);

  useEffect(() => {
    if (!allowed) {
      window.location.href = fallbackPath;
    }
  }, [allowed, fallbackPath]);

  if (!allowed) return null;
  return <>{children}</>;
}