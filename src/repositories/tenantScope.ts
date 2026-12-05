/**
 * Tenant scope registry used by LocalStorage repositories to automatically
 * bind every read and write operation to the currently authenticated organization.
 */
import { TenantIsolationError } from '@/src/lib/errors';

let activeOrganizationId: string | null = null;

export function setActiveTenantOrganizationId(organizationId: string | null): void {
  activeOrganizationId = organizationId;
}

export function getActiveTenantOrganizationId(): string | null {
  return activeOrganizationId;
}

export function resolveScopedOrganizationId(explicitOrgId?: string): string {
  const orgId = explicitOrgId ?? activeOrganizationId;
  if (!orgId) {
    throw new TenantIsolationError('No active organization scope is established.');
  }
  if (explicitOrgId && activeOrganizationId && activeOrganizationId !== 'platform' && explicitOrgId !== activeOrganizationId) {
    throw new TenantIsolationError('Cross-organization access is prohibited.');
  }
  return orgId;
}
