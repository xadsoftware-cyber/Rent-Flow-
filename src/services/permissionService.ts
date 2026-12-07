/**
 * Central RBAC permission matrix and authorization helper for RentFlow.
 * Used by both route guards and UI component visibility checks.
 */
import type { PermissionAction, PermissionResource, Role, User } from '@/src/domain/types';
import { AuthorizationError } from '@/src/lib/errors';

type RolePermissionRule = Partial<Record<PermissionResource, PermissionAction[]>>;

export const PERMISSION_MATRIX: Record<Role, RolePermissionRule> = {
  SUPER_ADMIN: {
    platform_organizations: ['view', 'create', 'update', 'manage_orgs'],
    organization: ['view'],
    ai_settings: ['view', 'manage_settings'],
  },
  AGENCY_ADMIN: {
    dashboard: ['view'],
    organization: ['view', 'update', 'manage_settings'],
    user: ['view', 'create', 'update', 'manage_users'],
    building: ['view', 'create', 'update', 'archive'],
    floor: ['view', 'create', 'update', 'delete'],
    unit: ['view', 'create', 'update', 'archive', 'export'],
    custom_field: ['view', 'create', 'update', 'delete', 'manage_settings'],
    audit_log: ['view'],
    event_log: ['view'],
    tenant: ['view', 'create', 'update', 'export'],
    owner: ['view', 'create', 'update', 'export'],
    vendor: ['view', 'create', 'update'],
    ownership: ['view', 'create', 'update'],
    lease: ['view', 'create', 'update', 'export'],
    invoice: ['view', 'create', 'update', 'export'],
    payment: ['view', 'create', 'update', 'export'],
    cheque: ['view', 'create', 'update', 'export'],
    ledger: ['view', 'export'],
    billing_settings: ['view', 'manage_settings'],
    document: ['view', 'create', 'delete'],
    scheduler: ['view', 'update'],
    maintenance_ticket: ['view', 'create', 'update', 'export'],
    approval_request: ['view', 'create', 'update'],
    vendor_job: ['view', 'create', 'update'],
    recurring_task: ['view', 'create', 'update', 'delete'],
    maintenance_report: ['view', 'export'],
    statement: ['view', 'create', 'update', 'export'],
    payout: ['view', 'create', 'update', 'export'],
    accounting_period: ['view', 'create', 'update'],
    deposit_settlement: ['view', 'create', 'update'],
    report: ['view', 'export'],
    integrity_check: ['view', 'create', 'update'],
    data_export: ['view', 'create', 'export'],
    accounting_export: ['view', 'export'],
    ai_settings: ['view', 'manage_settings', 'update'],
    collection_agent: ['view', 'create', 'update', 'approve'],
    insight: ['view', 'update'],
    lease_extraction: ['view', 'create', 'update'],
  },
  BUILDING_MANAGER: {
    dashboard: ['view'],
    building: ['view', 'update'],
    floor: ['view', 'create', 'update', 'delete'],
    unit: ['view', 'create', 'update', 'archive', 'export'],
    tenant: ['view', 'create', 'update', 'export'],
    owner: ['view', 'create', 'update', 'export'],
    vendor: ['view', 'create', 'update'],
    ownership: ['view', 'create', 'update'],
    lease: ['view', 'create', 'update', 'export'],
    invoice: ['view', 'create', 'update', 'export'],
    payment: ['view', 'create', 'update', 'export'],
    cheque: ['view', 'create', 'update', 'export'],
    ledger: ['view'],
    document: ['view', 'create', 'delete'],
    maintenance_ticket: ['view', 'create', 'update', 'export'],
    approval_request: ['view', 'create', 'update'],
    vendor_job: ['view', 'create', 'update'],
    recurring_task: ['view', 'create', 'update', 'delete'],
    maintenance_report: ['view', 'export'],
    deposit_settlement: ['view', 'create', 'update'],
    report: ['view', 'export'],
    ai_settings: ['view'],
    collection_agent: ['view', 'create', 'update', 'approve'],
    insight: ['view', 'update'],
    lease_extraction: ['view', 'create', 'update'],
  },
  OWNER: {
    portal: ['view'],
    ai_assistant: ['view', 'create'],
  },
  TENANT: {
    portal: ['view'],
    ai_assistant: ['view', 'create'],
  },
  VENDOR: {
    portal: ['view'],
  },
};

export function can(
  user: User | null | undefined,
  action: PermissionAction,
  resource: PermissionResource,
  targetBuildingId?: string
): boolean {
  if (!user || user.status !== 'ACTIVE') {
    return false;
  }

  const allowedActions = PERMISSION_MATRIX[user.role]?.[resource];
  if (!allowedActions || !allowedActions.includes(action)) {
    return false;
  }

  if (
    user.role === 'BUILDING_MANAGER' &&
    targetBuildingId &&
    (resource === 'building' ||
      resource === 'floor' ||
      resource === 'unit' ||
      resource === 'ownership' ||
      resource === 'lease' ||
      resource === 'invoice' ||
      resource === 'payment' ||
      resource === 'cheque' ||
      resource === 'maintenance_ticket' ||
      resource === 'approval_request' ||
      resource === 'vendor_job' ||
      resource === 'recurring_task' ||
      resource === 'deposit_settlement')
  ) {
    return user.assignedBuildingIds.includes(targetBuildingId);
  }

  return true;
}

export function assertCan(
  user: User | null | undefined,
  action: PermissionAction,
  resource: PermissionResource,
  targetBuildingId?: string
): asserts user is User {
  if (!can(user, action, resource, targetBuildingId)) {
    throw new AuthorizationError('You do not have permission to access or modify this resource.');
  }
}

export function getDefaultRouteForRole(role: Role): string {
  switch (role) {
    case 'SUPER_ADMIN':
      return '/admin/organizations';
    case 'AGENCY_ADMIN':
    case 'BUILDING_MANAGER':
      return '/dashboard';
    case 'OWNER':
    case 'TENANT':
    case 'VENDOR':
      return '/portal';
  }
}
