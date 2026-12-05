/**
 * Document storage and validation service for Leases, Tenants, Owners, Units, and Vendors.
 * Enforces 5 MB max file size and PDF/JPG/PNG type restrictions with full audit logging.
 */
import type { Document, DocumentEntityType, User } from '@/src/domain/types';
import { AuthorizationError, TenantIsolationError, ValidationError } from '@/src/lib/errors';
import { generateId } from '@/src/lib/id';
import {
  documentRepository,
  leaseRepository,
  maintenanceTicketRepository,
  ownerRepository,
  ownershipRepository,
  paymentRepository,
  tenantRepository,
  unitRepository,
  vendorJobRepository,
  vendorRepository,
} from '@/src/repositories';
import { auditService } from './auditService';
import { eventBus } from './eventBus';
import { assertCan } from './permissionService';

export const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;
export const ALLOWED_DOCUMENT_MIME_TYPES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
]);

export interface UploadDocumentInput {
  entityType: DocumentEntityType;
  entityId: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  dataUrl: string;
}

function canOwnerAccessTicket(
  ownerId: string,
  ticketId: string,
  organizationId: string
): boolean {
  const ticket = maintenanceTicketRepository.findById(ticketId, organizationId);
  if (!ticket) return false;
  const shares = ownershipRepository.findAllByOwner(ownerId, false, organizationId);
  if (ticket.unitId) {
    return shares.some((s) => s.unitId === ticket.unitId);
  }
  const units = unitRepository.findAll(organizationId);
  const ownedUnitBuildings = new Set(
    units.filter((u) => shares.some((s) => s.unitId === u.id)).map((u) => u.buildingId)
  );
  return ownedUnitBuildings.has(ticket.buildingId);
}

function assertPortalCanViewEntityDocuments(
  actor: User,
  entityType: DocumentEntityType,
  entityId: string
): void {
  if (actor.role === 'TENANT') {
    const tenant = tenantRepository.findByUserId(actor.id, actor.organizationId);
    if (!tenant) {
      throw new AuthorizationError('Tenant portal profile is not linked.');
    }
    if (entityType === 'TENANT' && entityId === tenant.id) return;
    if (entityType === 'LEASE') {
      const lease = leaseRepository.findById(entityId, actor.organizationId);
      if (lease && lease.tenantId === tenant.id) return;
    }
    if (entityType === 'PAYMENT') {
      const pay = paymentRepository.findById(entityId, actor.organizationId);
      if (pay && pay.tenantId === tenant.id) return;
    }
    if (entityType === 'MAINTENANCE_TICKET') {
      const ticket = maintenanceTicketRepository.findById(entityId, actor.organizationId);
      if (ticket) {
        if (ticket.raisedBy === actor.id) return;
        if (ticket.unitId) {
          const leases = leaseRepository.findAllByTenant(tenant.id, actor.organizationId);
          if (leases.some((l) => l.unitId === ticket.unitId)) return;
        }
      }
    }
    if (entityType === 'VENDOR_JOB') {
      const job = vendorJobRepository.findById(entityId, actor.organizationId);
      if (job) {
        const ticket = maintenanceTicketRepository.findById(job.ticketId, actor.organizationId);
        if (ticket) {
          if (ticket.raisedBy === actor.id) return;
          if (ticket.unitId) {
            const leases = leaseRepository.findAllByTenant(tenant.id, actor.organizationId);
            if (leases.some((l) => l.unitId === ticket.unitId)) return;
          }
        }
      }
    }
    throw new AuthorizationError('You do not have access to documents for this record.');
  }

  if (actor.role === 'OWNER') {
    const owner = ownerRepository.findByUserId(actor.id, actor.organizationId);
    if (!owner) {
      throw new AuthorizationError('Owner portal profile is not linked.');
    }
    if (entityType === 'OWNER' && entityId === owner.id) return;
    if (entityType === 'UNIT') {
      const shares = ownershipRepository.findAllByOwner(owner.id, false, actor.organizationId);
      if (shares.some((s) => s.unitId === entityId)) return;
    }
    if (entityType === 'MAINTENANCE_TICKET') {
      if (canOwnerAccessTicket(owner.id, entityId, actor.organizationId)) return;
    }
    if (entityType === 'VENDOR_JOB') {
      const job = vendorJobRepository.findById(entityId, actor.organizationId);
      if (job && canOwnerAccessTicket(owner.id, job.ticketId, actor.organizationId)) return;
    }
    throw new AuthorizationError('You do not have access to documents for this record.');
  }

  if (actor.role === 'VENDOR') {
    const vendor = vendorRepository.findByUserId(actor.id, actor.organizationId);
    if (!vendor) {
      throw new AuthorizationError('Vendor portal profile is not linked.');
    }
    if (entityType === 'VENDOR' && entityId === vendor.id) return;
    if (entityType === 'VENDOR_JOB') {
      const job = vendorJobRepository.findById(entityId, actor.organizationId);
      if (job && job.vendorId === vendor.id) return;
    }
    if (entityType === 'MAINTENANCE_TICKET') {
      const jobs = vendorJobRepository.findByTicket(entityId, actor.organizationId);
      if (jobs.some((j) => j.vendorId === vendor.id)) return;
    }
    throw new AuthorizationError('You do not have access to documents for this record.');
  }
}

export const documentService = {
  listByEntity(actor: User, entityType: DocumentEntityType, entityId: string): Document[] {
    if (actor.role === 'TENANT' || actor.role === 'OWNER' || actor.role === 'VENDOR') {
      assertPortalCanViewEntityDocuments(actor, entityType, entityId);
    } else {
      assertCan(actor, 'view', 'document');
    }
    return documentRepository.findByEntity(entityType, entityId, actor.organizationId);
  },

  getById(actor: User, documentId: string): Document {
    const doc = documentRepository.findById(documentId, actor.organizationId);
    if (!doc) {
      throw new TenantIsolationError('Document not found in your organization.');
    }
    if (actor.role === 'TENANT' || actor.role === 'OWNER' || actor.role === 'VENDOR') {
      assertPortalCanViewEntityDocuments(actor, doc.entityType, doc.entityId);
    } else {
      assertCan(actor, 'view', 'document');
    }
    return doc;
  },

  uploadDocument(actor: User, input: UploadDocumentInput): Document {
    if (actor.role === 'TENANT' || actor.role === 'OWNER' || actor.role === 'VENDOR') {
      if (input.entityType !== 'MAINTENANCE_TICKET' && input.entityType !== 'VENDOR_JOB') {
        throw new AuthorizationError('Portal accounts can only upload maintenance files.');
      }
      assertPortalCanViewEntityDocuments(actor, input.entityType, input.entityId);
    } else {
      assertCan(actor, 'create', 'document');
    }

    const cleanName = input.name.trim();
    if (!cleanName) {
      throw new ValidationError('Document file name is required.');
    }
    if (!ALLOWED_DOCUMENT_MIME_TYPES.has(input.mimeType)) {
      throw new ValidationError('Unsupported file format. Upload PDF, JPG, or PNG files only.');
    }
    if (!Number.isFinite(input.sizeBytes) || input.sizeBytes <= 0) {
      throw new ValidationError('File appears to be empty.');
    }
    if (input.sizeBytes > MAX_DOCUMENT_BYTES) {
      throw new ValidationError('File exceeds the 5 MB size limit.');
    }
    if (!input.dataUrl.startsWith('data:')) {
      throw new ValidationError('Invalid document payload.');
    }

    const doc = documentRepository.create(
      {
        id: generateId('doc'),
        organizationId: actor.organizationId,
        entityType: input.entityType,
        entityId: input.entityId,
        name: cleanName,
        mimeType: input.mimeType,
        sizeBytes: Math.round(input.sizeBytes),
        dataUrl: input.dataUrl,
        uploadedBy: actor.id,
        createdAt: new Date().toISOString(),
      },
      actor.organizationId
    );

    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'CREATE',
      entity: 'DOCUMENT',
      entityId: doc.id,
      before: null,
      after: {
        entityType: doc.entityType,
        entityId: doc.entityId,
        name: doc.name,
        mimeType: doc.mimeType,
        sizeBytes: doc.sizeBytes,
      },
    });

    eventBus.emit('document.uploaded', {
      organizationId: actor.organizationId,
      entityId: doc.id,
      actorId: actor.id,
      data: {
        entityType: doc.entityType,
        entityId: doc.entityId,
        name: doc.name,
        mimeType: doc.mimeType,
        sizeBytes: doc.sizeBytes,
      },
    });

    return doc;
  },

  deleteDocument(actor: User, documentId: string): void {
    assertCan(actor, 'delete', 'document');
    const existing = documentRepository.findById(documentId, actor.organizationId);
    if (!existing) {
      throw new TenantIsolationError('Document not found in your organization.');
    }

    documentRepository.delete(documentId, actor.organizationId);

    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'DELETE',
      entity: 'DOCUMENT',
      entityId: documentId,
      before: {
        entityType: existing.entityType,
        entityId: existing.entityId,
        name: existing.name,
      },
      after: null,
    });
  },
};
