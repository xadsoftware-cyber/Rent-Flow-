/**
 * AuditLog service recording immutable before/after change history for every
 * create, update, archive, restore, invite, and organization status mutation.
 */
import type { AuditAction, AuditEntityType, AuditLog, User } from '@/src/domain/types';
import { generateId } from '@/src/lib/id';
import { auditLogRepository } from '@/src/repositories';
import { assertCan } from './permissionService';

export interface RecordAuditInput {
  organizationId: string;
  actorId: string;
  action: AuditAction;
  entity: AuditEntityType;
  entityId: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
}

export interface AuditLogFilter {
  entity?: AuditEntityType | 'ALL';
  action?: AuditAction | 'ALL';
  actorId?: string | 'ALL';
  search?: string;
}

export const auditService = {
  record(input: RecordAuditInput): AuditLog {
    const entry: AuditLog = {
      id: generateId('aud'),
      organizationId: input.organizationId,
      actorId: input.actorId,
      action: input.action,
      entity: input.entity,
      entityId: input.entityId,
      before: input.before,
      after: input.after,
      createdAt: new Date().toISOString(),
    };
    return auditLogRepository.create(entry, input.organizationId);
  },

  listLogs(actor: User, filter: AuditLogFilter = {}): AuditLog[] {
    assertCan(actor, 'view', 'audit_log');
    let logs = auditLogRepository.findAll(actor.organizationId);

    if (filter.entity && filter.entity !== 'ALL') {
      logs = logs.filter((l) => l.entity === filter.entity);
    }
    if (filter.action && filter.action !== 'ALL') {
      logs = logs.filter((l) => l.action === filter.action);
    }
    if (filter.actorId && filter.actorId !== 'ALL') {
      logs = logs.filter((l) => l.actorId === filter.actorId);
    }
    if (filter.search && filter.search.trim()) {
      const q = filter.search.trim().toLowerCase();
      logs = logs.filter(
        (l) =>
          l.entityId.toLowerCase().includes(q) ||
          l.entity.toLowerCase().includes(q) ||
          l.action.toLowerCase().includes(q) ||
          JSON.stringify(l.after ?? {}).toLowerCase().includes(q) ||
          JSON.stringify(l.before ?? {}).toLowerCase().includes(q)
      );
    }
    return logs;
  },

  listRecentForDashboard(actor: User, limit = 8): AuditLog[] {
    assertCan(actor, 'view', 'dashboard');
    const logs = auditLogRepository.findAll(actor.organizationId);
    if (actor.role === 'BUILDING_MANAGER') {
      const allowed = new Set(actor.assignedBuildingIds);
      return logs
        .filter((l) => {
          if (l.entity === 'BUILDING') {
            return allowed.has(l.entityId);
          }
          if (
            l.entity === 'UNIT' ||
            l.entity === 'FLOOR' ||
            l.entity === 'LEASE' ||
            l.entity === 'OWNERSHIP' ||
            l.entity === 'INVOICE' ||
            l.entity === 'PAYMENT' ||
            l.entity === 'CHEQUE' ||
            l.entity === 'RECEIPT' ||
            l.entity === 'MAINTENANCE_TICKET' ||
            l.entity === 'APPROVAL_REQUEST' ||
            l.entity === 'VENDOR_JOB' ||
            l.entity === 'RECURRING_TASK'
          ) {
            const bId =
              (l.after?.buildingId as string | undefined) ??
              (l.before?.buildingId as string | undefined);
            return bId ? allowed.has(bId) : l.actorId === actor.id;
          }
          return l.actorId === actor.id;
        })
        .slice(0, limit);
    }
    return logs.slice(0, limit);
  },
};
