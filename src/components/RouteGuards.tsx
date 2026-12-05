import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import type { PermissionAction, PermissionResource } from '@/src/domain/types';
import { ForbiddenPage } from '@/src/pages/ForbiddenPage';
import { can } from '@/src/services/permissionService';
import { useAppStore } from '@/src/store/useAppStore';

export function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const currentUser = useAppStore((s) => s.currentUser);
  const initialized = useAppStore((s) => s.initialized);
  const location = useLocation();

  if (!initialized) {
    return null;
  }

  if (!currentUser) {
    return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  }

  return <>{children}</>;
}

interface RequirePermissionProps {
  action: PermissionAction;
  resource: PermissionResource;
  children: React.ReactNode;
}

export function RequirePermission({ action, resource, children }: RequirePermissionProps) {
  const currentUser = useAppStore((s) => s.currentUser);

  if (!currentUser) {
    return <Navigate to="/login" replace />;
  }

  if (!can(currentUser, action, resource)) {
    return <ForbiddenPage />;
  }

  return <>{children}</>;
}
