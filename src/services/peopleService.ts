/**
 * People management service for Tenants, Owners, and Vendors.
 * Enforces organization email uniqueness, phone and IBAN validation,
 * safe deactivation, portal invite issuance, and CSV exports.
 */
import type {
  Building,
  CurrencyCode,
  Document,
  Invite,
  Invoice,
  Lease,
  NotificationPreference,
  OwnerProfile,
  Ownership,
  Role,
  TenantProfile,
  Unit,
  User,
  VendorProfile,
  VendorTrade,
} from '@/src/domain/types';
import { buildCsv } from '@/src/lib/csv';
import { TenantIsolationError, ValidationError } from '@/src/lib/errors';
import { hashPassword } from '@/src/lib/hash';
import { generateId, generateToken } from '@/src/lib/id';
import { fromMinorUnits } from '@/src/lib/money';
import {
  buildingRepository,
  documentRepository,
  inviteRepository,
  invoiceRepository,
  leaseRepository,
  ledgerRepository,
  maintenanceTicketRepository,
  ownerRepository,
  ownershipRepository,
  tenantRepository,
  unitRepository,
  userRepository,
  vendorJobRepository,
  vendorRepository,
} from '@/src/repositories';
import { auditService } from './auditService';
import { eventBus } from './eventBus';
import { notificationService } from './notificationService';
import { assertCan } from './permissionService';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_REGEX = /^\+?[\d\s\-()]{7,20}$/;
const IBAN_REGEX = /^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/;

function validateEmail(email: string): string {
  const clean = email.trim().toLowerCase();
  if (!EMAIL_REGEX.test(clean)) {
    throw new ValidationError('Please enter a valid email address.');
  }
  return clean;
}

function validatePhone(phone: string, fieldLabel = 'Phone number'): string {
  const clean = phone.trim();
  if (!PHONE_REGEX.test(clean)) {
    throw new ValidationError(`${fieldLabel} must be 7–20 digits (e.g. +971 50 123 4567).`);
  }
  return clean;
}

function validateIban(ibanOrAccount: string): string {
  const normalized = ibanOrAccount.replace(/\s+/g, '').toUpperCase();
  if (!IBAN_REGEX.test(normalized)) {
    throw new ValidationError(
      'Enter a valid IBAN (2-letter country code, 2 check digits, and 10–30 alphanumeric characters).'
    );
  }
  return normalized;
}

export interface SaveTenantInput {
  fullName: string;
  email: string;
  phone: string;
  nationalId: string;
  nationality: string;
  emergencyContactName: string;
  emergencyContactPhone: string;
  notes: string;
}

export interface SaveOwnerInput {
  fullName: string;
  email: string;
  phone: string;
  nationalId: string;
  bankName: string;
  ibanOrAccount: string;
  maintenanceApprovalLimitMinor: number;
  notes: string;
}

export interface SaveVendorInput {
  companyName: string;
  contactName: string;
  email: string;
  phone: string;
  trades: VendorTrade[];
  hourlyRateMinor: number;
  rating: number;
  serviceAreaBuildingIds?: string[];
}

export interface TenantDetailBundle {
  tenant: TenantProfile;
  leases: Lease[];
  invoices: Invoice[];
  documents: Document[];
  preference: NotificationPreference;
  unitMap: Map<string, Unit>;
  buildingMap: Map<string, Building>;
}

export interface OwnerPortfolioUnitItem {
  ownership: Ownership;
  unit: Unit;
  building: Building | null;
  activeLease: Lease | null;
  tenantName: string | null;
}

export interface OwnerDetailBundle {
  owner: OwnerProfile;
  portfolio: OwnerPortfolioUnitItem[];
  documents: Document[];
  preference: NotificationPreference;
}

export interface VendorDetailBundle {
  vendor: VendorProfile;
  documents: Document[];
  buildings: Building[];
  jobs: Array<{
    job: import('@/src/domain/types').VendorJob;
    ticket: import('@/src/domain/types').MaintenanceTicket | null;
    buildingName: string;
    unitNumber: string;
  }>;
  metrics: {
    completedJobs: number;
    activeJobs: number;
    avgResponseHours: number;
    avgResolutionHours: number;
    ratingAvg: number;
    reopenRatePercent: number;
    payableBalanceMinor: number;
  };
}

function issueProfilePortalInvite(
  actor: User,
  params: {
    profileType: 'TENANT' | 'OWNER' | 'VENDOR';
    profileId: string;
    name: string;
    email: string;
    phone: string;
    role: Extract<Role, 'TENANT' | 'OWNER' | 'VENDOR'>;
    alreadyLinkedUserId?: string;
  }
): { invite: Invite; invitePath: string; user: User } {
  if (params.alreadyLinkedUserId) {
    const linked = userRepository.findById(params.alreadyLinkedUserId, actor.organizationId);
    if (linked && linked.status === 'ACTIVE') {
      throw new ValidationError('This profile already has an active portal account.');
    }
  }

  const normalizedEmail = params.email.trim().toLowerCase();
  const existingGlobalUser = userRepository.findByEmailForAuth(normalizedEmail);
  let targetUser: User;

  if (existingGlobalUser) {
    if (existingGlobalUser.organizationId !== actor.organizationId) {
      throw new ValidationError(
        `Email "${normalizedEmail}" is already registered under another organization.`
      );
    }
    if (existingGlobalUser.role !== params.role) {
      throw new ValidationError(
        `Email "${normalizedEmail}" already belongs to a ${existingGlobalUser.role} account in this organization.`
      );
    }
    targetUser = existingGlobalUser;
  } else {
    targetUser = userRepository.create(
      {
        id: generateId('usr'),
        organizationId: actor.organizationId,
        name: params.name,
        email: normalizedEmail,
        phone: params.phone,
        role: params.role,
        passwordHash: hashPassword(generateToken('tmp')),
        status: 'INVITED',
        assignedBuildingIds: [],
        language: 'en',
        createdAt: new Date().toISOString(),
      },
      actor.organizationId
    );
  }

  const token = generateToken('inv');
  const invite = inviteRepository.create(
    {
      id: generateId('inv'),
      organizationId: actor.organizationId,
      email: normalizedEmail,
      role: params.role,
      token,
      assignedBuildingIds: [],
      profileType: params.profileType,
      profileId: params.profileId,
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
      acceptedAt: null,
    },
    actor.organizationId
  );

  auditService.record({
    organizationId: actor.organizationId,
    actorId: actor.id,
    action: 'INVITE',
    entity: params.profileType,
    entityId: params.profileId,
    before: null,
    after: {
      email: normalizedEmail,
      role: params.role,
      inviteId: invite.id,
      userId: targetUser.id,
    },
  });

  eventBus.emit('user.invited', {
    organizationId: actor.organizationId,
    entityId: targetUser.id,
    actorId: actor.id,
    data: {
      email: normalizedEmail,
      role: params.role,
      inviteId: invite.id,
      profileType: params.profileType,
      profileId: params.profileId,
    },
  });

  return {
    invite,
    invitePath: `/invite/${token}`,
    user: targetUser,
  };
}

export const peopleService = {
  // =====================================
  // TENANTS
  // =====================================

  listTenants(actor: User): TenantProfile[] {
    assertCan(actor, 'view', 'tenant');
    return tenantRepository
      .findAll(actor.organizationId)
      .sort((a, b) => a.fullName.localeCompare(b.fullName));
  },

  getTenantDetail(actor: User, tenantId: string): TenantDetailBundle {
    assertCan(actor, 'view', 'tenant');
    const tenant = tenantRepository.findById(tenantId, actor.organizationId);
    if (!tenant) {
      throw new TenantIsolationError('Tenant profile not found in your organization.');
    }

    const leases = leaseRepository
      .findAllByTenant(tenant.id, actor.organizationId)
      .sort((a, b) => b.startDate.localeCompare(a.startDate));
    const invoices = invoiceRepository
      .findAllByTenant(tenant.id, actor.organizationId)
      .sort((a, b) => b.dueDate.localeCompare(a.dueDate));
    const documents = documentRepository.findByEntity('TENANT', tenant.id, actor.organizationId);
    const preference = notificationService.getPreference(actor, 'TENANT', tenant.id);

    const units = unitRepository.findAll(actor.organizationId);
    const buildings = buildingRepository.findAll(actor.organizationId);

    return {
      tenant,
      leases,
      invoices,
      documents,
      preference,
      unitMap: new Map(units.map((u) => [u.id, u])),
      buildingMap: new Map(buildings.map((b) => [b.id, b])),
    };
  },

  createTenant(actor: User, input: SaveTenantInput): TenantProfile {
    assertCan(actor, 'create', 'tenant');

    const fullName = input.fullName.trim();
    const nationalId = input.nationalId.trim();
    const nationality = input.nationality.trim();
    const emergencyContactName = input.emergencyContactName.trim();

    if (!fullName) throw new ValidationError('Tenant full name is required.');
    const email = validateEmail(input.email);
    const phone = validatePhone(input.phone, 'Phone');
    if (!nationalId) throw new ValidationError('National ID / Passport / Trade License is required.');
    if (!nationality) throw new ValidationError('Nationality is required.');
    if (!emergencyContactName) throw new ValidationError('Emergency contact name is required.');
    const emergencyContactPhone = validatePhone(
      input.emergencyContactPhone,
      'Emergency contact phone'
    );

    const dup = tenantRepository.findByEmail(email, actor.organizationId);
    if (dup) {
      throw new ValidationError(`A tenant with email "${email}" already exists.`);
    }

    const tenant = tenantRepository.create(
      {
        id: generateId('ten'),
        organizationId: actor.organizationId,
        fullName,
        email,
        phone,
        nationalId,
        nationality,
        emergencyContactName,
        emergencyContactPhone,
        notes: input.notes.trim(),
        status: 'ACTIVE',
        createdAt: new Date().toISOString(),
      },
      actor.organizationId
    );

    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'CREATE',
      entity: 'TENANT',
      entityId: tenant.id,
      before: null,
      after: { fullName: tenant.fullName, email: tenant.email, phone: tenant.phone },
    });

    eventBus.emit('tenant.created', {
      organizationId: actor.organizationId,
      entityId: tenant.id,
      actorId: actor.id,
      data: { fullName: tenant.fullName, email: tenant.email },
    });

    return tenant;
  },

  updateTenant(actor: User, tenantId: string, input: SaveTenantInput): TenantProfile {
    assertCan(actor, 'update', 'tenant');
    const existing = tenantRepository.findById(tenantId, actor.organizationId);
    if (!existing) {
      throw new TenantIsolationError('Tenant profile not found in your organization.');
    }

    const fullName = input.fullName.trim();
    const nationalId = input.nationalId.trim();
    const nationality = input.nationality.trim();
    const emergencyContactName = input.emergencyContactName.trim();

    if (!fullName) throw new ValidationError('Tenant full name is required.');
    const email = validateEmail(input.email);
    const phone = validatePhone(input.phone, 'Phone');
    if (!nationalId) throw new ValidationError('National ID / Passport / Trade License is required.');
    if (!nationality) throw new ValidationError('Nationality is required.');
    if (!emergencyContactName) throw new ValidationError('Emergency contact name is required.');
    const emergencyContactPhone = validatePhone(
      input.emergencyContactPhone,
      'Emergency contact phone'
    );

    const dup = tenantRepository.findByEmail(email, actor.organizationId);
    if (dup && dup.id !== tenantId) {
      throw new ValidationError(`Another tenant already uses email "${email}".`);
    }

    const updated = tenantRepository.update(
      tenantId,
      {
        fullName,
        email,
        phone,
        nationalId,
        nationality,
        emergencyContactName,
        emergencyContactPhone,
        notes: input.notes.trim(),
      },
      actor.organizationId
    );

    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'UPDATE',
      entity: 'TENANT',
      entityId: tenantId,
      before: { fullName: existing.fullName, email: existing.email, phone: existing.phone },
      after: { fullName: updated.fullName, email: updated.email, phone: updated.phone },
    });

    eventBus.emit('tenant.updated', {
      organizationId: actor.organizationId,
      entityId: tenantId,
      actorId: actor.id,
      data: { fullName: updated.fullName, email: updated.email, status: updated.status },
    });

    return updated;
  },

  toggleTenantStatus(actor: User, tenantId: string): TenantProfile {
    assertCan(actor, 'update', 'tenant');
    const existing = tenantRepository.findById(tenantId, actor.organizationId);
    if (!existing) {
      throw new TenantIsolationError('Tenant profile not found in your organization.');
    }

    const nextStatus = existing.status === 'ACTIVE' ? 'FORMER' : 'ACTIVE';
    if (nextStatus === 'FORMER') {
      const leases = leaseRepository.findAllByTenant(tenantId, actor.organizationId);
      const activeLease = leases.find((l) => l.status === 'ACTIVE' || l.status === 'EXPIRING');
      if (activeLease) {
        throw new ValidationError(
          'Cannot mark tenant as FORMER while they have an active or expiring lease.'
        );
      }
    }

    const updated = tenantRepository.update(
      tenantId,
      { status: nextStatus },
      actor.organizationId
    );

    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'UPDATE',
      entity: 'TENANT',
      entityId: tenantId,
      before: { status: existing.status },
      after: { status: updated.status },
    });

    eventBus.emit('tenant.updated', {
      organizationId: actor.organizationId,
      entityId: tenantId,
      actorId: actor.id,
      data: { status: updated.status, fullName: updated.fullName },
    });

    return updated;
  },

  sendTenantPortalInvite(
    actor: User,
    tenantId: string
  ): { invite: Invite; invitePath: string; user: User } {
    assertCan(actor, 'update', 'tenant');
    const tenant = tenantRepository.findById(tenantId, actor.organizationId);
    if (!tenant) {
      throw new TenantIsolationError('Tenant profile not found.');
    }
    return issueProfilePortalInvite(actor, {
      profileType: 'TENANT',
      profileId: tenant.id,
      name: tenant.fullName,
      email: tenant.email,
      phone: tenant.phone,
      role: 'TENANT',
      alreadyLinkedUserId: tenant.userId,
    });
  },

  exportTenantsCsv(actor: User, tenants: TenantProfile[]): string {
    assertCan(actor, 'export', 'tenant');
    const leases = leaseRepository.findAll(actor.organizationId);
    const headers = [
      'Full Name',
      'Email',
      'Phone',
      'National ID',
      'Nationality',
      'Emergency Contact',
      'Emergency Phone',
      'Status',
      'Active Leases',
      'Total Leases',
    ];
    const rows = tenants.map((t) => {
      const tLeases = leases.filter((l) => l.tenantId === t.id);
      const activeCount = tLeases.filter(
        (l) => l.status === 'ACTIVE' || l.status === 'EXPIRING'
      ).length;
      return [
        t.fullName,
        t.email,
        t.phone,
        t.nationalId,
        t.nationality,
        t.emergencyContactName,
        t.emergencyContactPhone,
        t.status,
        activeCount,
        tLeases.length,
      ];
    });
    return buildCsv(headers, rows);
  },

  // =====================================
  // OWNERS
  // =====================================

  listOwners(actor: User): OwnerProfile[] {
    assertCan(actor, 'view', 'owner');
    return ownerRepository
      .findAll(actor.organizationId)
      .sort((a, b) => a.fullName.localeCompare(b.fullName));
  },

  getOwnerDetail(actor: User, ownerId: string): OwnerDetailBundle {
    assertCan(actor, 'view', 'owner');
    const owner = ownerRepository.findById(ownerId, actor.organizationId);
    if (!owner) {
      throw new TenantIsolationError('Owner profile not found in your organization.');
    }

    const shares = ownershipRepository.findAllByOwner(owner.id, false, actor.organizationId);
    const units = unitRepository.findAll(actor.organizationId);
    const unitMap = new Map(units.map((u) => [u.id, u]));
    const buildings = buildingRepository.findAll(actor.organizationId);
    const buildingMap = new Map(buildings.map((b) => [b.id, b]));
    const leases = leaseRepository.findAll(actor.organizationId);
    const tenants = tenantRepository.findAll(actor.organizationId);
    const tenantMap = new Map(tenants.map((t) => [t.id, t]));

    const portfolio: OwnerPortfolioUnitItem[] = shares
      .map((ownership) => {
        const unit = unitMap.get(ownership.unitId);
        if (!unit) return null;
        const building = buildingMap.get(unit.buildingId) ?? null;
        const activeLease =
          leases.find(
            (l) => l.unitId === unit.id && (l.status === 'ACTIVE' || l.status === 'EXPIRING')
          ) ?? null;
        const tenantName = activeLease ? tenantMap.get(activeLease.tenantId)?.fullName ?? null : null;
        return {
          ownership,
          unit,
          building,
          activeLease,
          tenantName,
        };
      })
      .filter((item): item is OwnerPortfolioUnitItem => item !== null);

    const documents = documentRepository.findByEntity('OWNER', owner.id, actor.organizationId);
    const preference = notificationService.getPreference(actor, 'OWNER', owner.id);

    return {
      owner,
      portfolio,
      documents,
      preference,
    };
  },

  createOwner(actor: User, input: SaveOwnerInput): OwnerProfile {
    assertCan(actor, 'create', 'owner');

    const fullName = input.fullName.trim();
    const nationalId = input.nationalId.trim();
    const bankName = input.bankName.trim();
    if (!fullName) throw new ValidationError('Owner full name is required.');
    const email = validateEmail(input.email);
    const phone = validatePhone(input.phone, 'Phone');
    if (!nationalId) throw new ValidationError('National ID / Passport is required.');
    if (!bankName) throw new ValidationError('Bank name is required.');
    const ibanOrAccount = validateIban(input.ibanOrAccount);
    if (!Number.isFinite(input.maintenanceApprovalLimitMinor) || input.maintenanceApprovalLimitMinor < 0) {
      throw new ValidationError('Maintenance approval limit cannot be negative.');
    }

    const dup = ownerRepository.findByEmail(email, actor.organizationId);
    if (dup) {
      throw new ValidationError(`An owner with email "${email}" already exists.`);
    }

    const owner = ownerRepository.create(
      {
        id: generateId('own'),
        organizationId: actor.organizationId,
        fullName,
        email,
        phone,
        nationalId,
        bankName,
        ibanOrAccount,
        maintenanceApprovalLimitMinor: Math.round(input.maintenanceApprovalLimitMinor),
        notes: input.notes.trim(),
        status: 'ACTIVE',
        createdAt: new Date().toISOString(),
      },
      actor.organizationId
    );

    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'CREATE',
      entity: 'OWNER',
      entityId: owner.id,
      before: null,
      after: { fullName: owner.fullName, email: owner.email, bankName: owner.bankName },
    });

    eventBus.emit('owner.created', {
      organizationId: actor.organizationId,
      entityId: owner.id,
      actorId: actor.id,
      data: { fullName: owner.fullName, email: owner.email },
    });

    return owner;
  },

  updateOwner(actor: User, ownerId: string, input: SaveOwnerInput): OwnerProfile {
    assertCan(actor, 'update', 'owner');
    const existing = ownerRepository.findById(ownerId, actor.organizationId);
    if (!existing) {
      throw new TenantIsolationError('Owner profile not found in your organization.');
    }

    const fullName = input.fullName.trim();
    const nationalId = input.nationalId.trim();
    const bankName = input.bankName.trim();
    if (!fullName) throw new ValidationError('Owner full name is required.');
    const email = validateEmail(input.email);
    const phone = validatePhone(input.phone, 'Phone');
    if (!nationalId) throw new ValidationError('National ID / Passport is required.');
    if (!bankName) throw new ValidationError('Bank name is required.');
    const ibanOrAccount = validateIban(input.ibanOrAccount);
    if (!Number.isFinite(input.maintenanceApprovalLimitMinor) || input.maintenanceApprovalLimitMinor < 0) {
      throw new ValidationError('Maintenance approval limit cannot be negative.');
    }

    const dup = ownerRepository.findByEmail(email, actor.organizationId);
    if (dup && dup.id !== ownerId) {
      throw new ValidationError(`Another owner already uses email "${email}".`);
    }

    const updated = ownerRepository.update(
      ownerId,
      {
        fullName,
        email,
        phone,
        nationalId,
        bankName,
        ibanOrAccount,
        maintenanceApprovalLimitMinor: Math.round(input.maintenanceApprovalLimitMinor),
        notes: input.notes.trim(),
      },
      actor.organizationId
    );

    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'UPDATE',
      entity: 'OWNER',
      entityId: ownerId,
      before: { fullName: existing.fullName, email: existing.email, ibanOrAccount: existing.ibanOrAccount },
      after: { fullName: updated.fullName, email: updated.email, ibanOrAccount: updated.ibanOrAccount },
    });

    eventBus.emit('owner.updated', {
      organizationId: actor.organizationId,
      entityId: ownerId,
      actorId: actor.id,
      data: { fullName: updated.fullName, email: updated.email, status: updated.status },
    });

    return updated;
  },

  toggleOwnerStatus(actor: User, ownerId: string): OwnerProfile {
    assertCan(actor, 'update', 'owner');
    const existing = ownerRepository.findById(ownerId, actor.organizationId);
    if (!existing) {
      throw new TenantIsolationError('Owner profile not found in your organization.');
    }

    const nextStatus = existing.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
    if (nextStatus === 'INACTIVE') {
      const activeShares = ownershipRepository.findAllByOwner(ownerId, false, actor.organizationId);
      if (activeShares.length > 0) {
        throw new ValidationError(
          `Cannot deactivate owner while they hold active ownership in ${activeShares.length} unit(s). Transfer unit shares first.`
        );
      }
    }

    const updated = ownerRepository.update(
      ownerId,
      { status: nextStatus },
      actor.organizationId
    );

    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'UPDATE',
      entity: 'OWNER',
      entityId: ownerId,
      before: { status: existing.status },
      after: { status: updated.status },
    });

    eventBus.emit('owner.updated', {
      organizationId: actor.organizationId,
      entityId: ownerId,
      actorId: actor.id,
      data: { status: updated.status, fullName: updated.fullName },
    });

    return updated;
  },

  sendOwnerPortalInvite(
    actor: User,
    ownerId: string
  ): { invite: Invite; invitePath: string; user: User } {
    assertCan(actor, 'update', 'owner');
    const owner = ownerRepository.findById(ownerId, actor.organizationId);
    if (!owner) {
      throw new TenantIsolationError('Owner profile not found.');
    }
    return issueProfilePortalInvite(actor, {
      profileType: 'OWNER',
      profileId: owner.id,
      name: owner.fullName,
      email: owner.email,
      phone: owner.phone,
      role: 'OWNER',
      alreadyLinkedUserId: owner.userId,
    });
  },

  exportOwnersCsv(actor: User, owners: OwnerProfile[], currency: CurrencyCode): string {
    assertCan(actor, 'export', 'owner');
    const ownerships = ownershipRepository.findAll(actor.organizationId).filter((o) => !o.endDate);
    const headers = [
      'Full Name',
      'Email',
      'Phone',
      'National ID',
      'Bank Name',
      'IBAN',
      `Approval Limit (${currency})`,
      'Owned Units Count',
      'Status',
    ];
    const rows = owners.map((o) => [
      o.fullName,
      o.email,
      o.phone,
      o.nationalId,
      o.bankName,
      o.ibanOrAccount,
      fromMinorUnits(o.maintenanceApprovalLimitMinor, currency),
      ownerships.filter((sh) => sh.ownerId === o.id).length,
      o.status,
    ]);
    return buildCsv(headers, rows);
  },

  // =====================================
  // VENDORS
  // =====================================

  listVendors(actor: User): VendorProfile[] {
    assertCan(actor, 'view', 'vendor');
    return vendorRepository
      .findAll(actor.organizationId)
      .sort((a, b) => a.companyName.localeCompare(b.companyName));
  },

  getVendorDetail(actor: User, vendorId: string): VendorDetailBundle {
    assertCan(actor, 'view', 'vendor');
    const vendor = vendorRepository.findById(vendorId, actor.organizationId);
    if (!vendor) {
      throw new TenantIsolationError('Vendor profile not found in your organization.');
    }
    const documents = documentRepository.findByEntity('VENDOR', vendor.id, actor.organizationId);
    const buildings = buildingRepository.findAll(actor.organizationId);
    const buildingMap = new Map(buildings.map((b) => [b.id, b]));
    const unitMap = new Map(unitRepository.findAll(actor.organizationId).map((u) => [u.id, u]));
    const ticketMap = new Map(
      maintenanceTicketRepository.findAll(actor.organizationId).map((t) => [t.id, t])
    );

    const rawJobs = vendorJobRepository.findByVendor(vendor.id, actor.organizationId);
    const jobs = rawJobs.map((job) => {
      const ticket = ticketMap.get(job.ticketId) ?? null;
      const unit = ticket?.unitId ? unitMap.get(ticket.unitId) : undefined;
      const building = ticket ? buildingMap.get(ticket.buildingId) : undefined;
      return {
        job,
        ticket,
        buildingName: building?.name ?? '-',
        unitNumber: unit?.unitNumber ?? (ticket?.location === 'common area' ? 'Common Area' : '-'),
      };
    });

    const doneJobs = rawJobs.filter((j) => j.status === 'DONE');
    const activeJobs = rawJobs.filter((j) =>
      j.status === 'OFFERED' ||
      j.status === 'ACCEPTED' ||
      j.status === 'SCHEDULED' ||
      j.status === 'IN_PROGRESS'
    ).length;

    const responseHoursList = rawJobs
      .filter((j) => j.acceptedAt)
      .map(
        (j) =>
          Math.max(0, new Date(j.acceptedAt!).getTime() - new Date(j.offeredAt).getTime()) /
          3600_000
      );
    const resolutionHoursList = doneJobs
      .filter((j) => j.completedAt)
      .map(
        (j) =>
          Math.max(0, new Date(j.completedAt!).getTime() - new Date(j.offeredAt).getTime()) /
          3600_000
      );

    const avgResponseHours =
      responseHoursList.length > 0
        ? Math.round(
            (responseHoursList.reduce((a, b) => a + b, 0) / responseHoursList.length) * 10
          ) / 10
        : vendor.avgResponseHours ?? 0;
    const avgResolutionHours =
      resolutionHoursList.length > 0
        ? Math.round(
            (resolutionHoursList.reduce((a, b) => a + b, 0) / resolutionHoursList.length) * 10
          ) / 10
        : vendor.avgResolutionHours ?? 0;

    const ratedTickets = Array.from(ticketMap.values()).filter(
      (t) => t.vendorId === vendor.id && t.rating
    );
    const ratingAvg =
      ratedTickets.length > 0
        ? Math.round(
            (ratedTickets.reduce((s, t) => s + (t.rating?.stars ?? 0), 0) / ratedTickets.length) *
              10
          ) / 10
        : vendor.ratingAvg ?? vendor.rating;

    const reopenedCount = doneJobs.filter((j) => {
      const t = ticketMap.get(j.ticketId);
      return t && t.reopenCount > 0;
    }).length;
    const reopenRatePercent =
      doneJobs.length > 0 ? Math.round((reopenedCount / doneJobs.length) * 100) : 0;

    const jobIdSet = new Set(rawJobs.map((j) => j.id));
    const entries = ledgerRepository.findAll(actor.organizationId);
    let payableBalanceMinor = 0;
    for (const e of entries) {
      if (e.account === 'VENDOR_PAYABLE' && jobIdSet.has(e.refId)) {
        payableBalanceMinor += e.creditMinor - e.debitMinor;
      }
    }

    return {
      vendor,
      documents,
      buildings,
      jobs,
      metrics: {
        completedJobs: doneJobs.length || vendor.completedJobs || 0,
        activeJobs,
        avgResponseHours,
        avgResolutionHours,
        ratingAvg,
        reopenRatePercent,
        payableBalanceMinor: Math.max(0, payableBalanceMinor),
      },
    };
  },

  createVendor(actor: User, input: SaveVendorInput): VendorProfile {
    assertCan(actor, 'create', 'vendor');
    const companyName = input.companyName.trim();
    const contactName = input.contactName.trim();
    if (!companyName) throw new ValidationError('Company name is required.');
    if (!contactName) throw new ValidationError('Primary contact name is required.');
    const email = validateEmail(input.email);
    const phone = validatePhone(input.phone, 'Phone');
    if (input.trades.length === 0) {
      throw new ValidationError('Select at least one trade specialty.');
    }
    if (!Number.isFinite(input.hourlyRateMinor) || input.hourlyRateMinor < 0) {
      throw new ValidationError('Hourly rate cannot be negative.');
    }
    if (!Number.isFinite(input.rating) || input.rating < 0 || input.rating > 5) {
      throw new ValidationError('Rating must be between 0 and 5.');
    }

    const dup = vendorRepository.findByEmail(email, actor.organizationId);
    if (dup) {
      throw new ValidationError(`A vendor with email "${email}" already exists.`);
    }

    const cleanRating = Math.round(input.rating * 10) / 10;
    const allBuildingIds = buildingRepository
      .findAll(actor.organizationId)
      .filter((b) => b.status === 'ACTIVE')
      .map((b) => b.id);
    const serviceAreaBuildingIds =
      input.serviceAreaBuildingIds && input.serviceAreaBuildingIds.length > 0
        ? Array.from(new Set(input.serviceAreaBuildingIds))
        : allBuildingIds;

    const vendor = vendorRepository.create(
      {
        id: generateId('vnd'),
        organizationId: actor.organizationId,
        companyName,
        contactName,
        email,
        phone,
        trades: Array.from(new Set(input.trades)),
        hourlyRateMinor: Math.round(input.hourlyRateMinor),
        rating: cleanRating,
        ratingAvg: cleanRating,
        completedJobs: 0,
        avgResponseHours: 0,
        avgResolutionHours: 0,
        serviceAreaBuildingIds,
        status: 'ACTIVE',
        createdAt: new Date().toISOString(),
      },
      actor.organizationId
    );

    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'CREATE',
      entity: 'VENDOR',
      entityId: vendor.id,
      before: null,
      after: {
        companyName: vendor.companyName,
        contactName: vendor.contactName,
        trades: vendor.trades,
        serviceAreaBuildingIds: vendor.serviceAreaBuildingIds,
      },
    });

    eventBus.emit('vendor.created', {
      organizationId: actor.organizationId,
      entityId: vendor.id,
      actorId: actor.id,
      data: { companyName: vendor.companyName, trades: vendor.trades },
    });

    return vendor;
  },

  updateVendor(actor: User, vendorId: string, input: SaveVendorInput): VendorProfile {
    assertCan(actor, 'update', 'vendor');
    const existing = vendorRepository.findById(vendorId, actor.organizationId);
    if (!existing) {
      throw new TenantIsolationError('Vendor profile not found in your organization.');
    }

    const companyName = input.companyName.trim();
    const contactName = input.contactName.trim();
    if (!companyName) throw new ValidationError('Company name is required.');
    if (!contactName) throw new ValidationError('Primary contact name is required.');
    const email = validateEmail(input.email);
    const phone = validatePhone(input.phone, 'Phone');
    if (input.trades.length === 0) {
      throw new ValidationError('Select at least one trade specialty.');
    }
    if (!Number.isFinite(input.hourlyRateMinor) || input.hourlyRateMinor < 0) {
      throw new ValidationError('Hourly rate cannot be negative.');
    }
    if (!Number.isFinite(input.rating) || input.rating < 0 || input.rating > 5) {
      throw new ValidationError('Rating must be between 0 and 5.');
    }

    const dup = vendorRepository.findByEmail(email, actor.organizationId);
    if (dup && dup.id !== vendorId) {
      throw new ValidationError(`Another vendor already uses email "${email}".`);
    }

    const cleanRating = Math.round(input.rating * 10) / 10;
    const serviceAreaBuildingIds =
      input.serviceAreaBuildingIds !== undefined
        ? Array.from(new Set(input.serviceAreaBuildingIds))
        : existing.serviceAreaBuildingIds ?? [];

    const updated = vendorRepository.update(
      vendorId,
      {
        companyName,
        contactName,
        email,
        phone,
        trades: Array.from(new Set(input.trades)),
        hourlyRateMinor: Math.round(input.hourlyRateMinor),
        rating: cleanRating,
        ratingAvg: existing.ratingAvg ?? cleanRating,
        serviceAreaBuildingIds,
      },
      actor.organizationId
    );

    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'UPDATE',
      entity: 'VENDOR',
      entityId: vendorId,
      before: { companyName: existing.companyName, trades: existing.trades },
      after: { companyName: updated.companyName, trades: updated.trades },
    });

    eventBus.emit('vendor.updated', {
      organizationId: actor.organizationId,
      entityId: vendorId,
      actorId: actor.id,
      data: { companyName: updated.companyName, status: updated.status },
    });

    return updated;
  },

  toggleVendorStatus(actor: User, vendorId: string): VendorProfile {
    assertCan(actor, 'update', 'vendor');
    const existing = vendorRepository.findById(vendorId, actor.organizationId);
    if (!existing) {
      throw new TenantIsolationError('Vendor profile not found in your organization.');
    }
    const nextStatus = existing.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
    const updated = vendorRepository.update(
      vendorId,
      { status: nextStatus },
      actor.organizationId
    );

    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'UPDATE',
      entity: 'VENDOR',
      entityId: vendorId,
      before: { status: existing.status },
      after: { status: updated.status },
    });

    eventBus.emit('vendor.updated', {
      organizationId: actor.organizationId,
      entityId: vendorId,
      actorId: actor.id,
      data: { companyName: updated.companyName, status: updated.status },
    });

    return updated;
  },

  sendVendorPortalInvite(
    actor: User,
    vendorId: string
  ): { invite: Invite; invitePath: string; user: User } {
    assertCan(actor, 'update', 'vendor');
    const vendor = vendorRepository.findById(vendorId, actor.organizationId);
    if (!vendor) {
      throw new TenantIsolationError('Vendor profile not found.');
    }
    return issueProfilePortalInvite(actor, {
      profileType: 'VENDOR',
      profileId: vendor.id,
      name: vendor.contactName,
      email: vendor.email,
      phone: vendor.phone,
      role: 'VENDOR',
      alreadyLinkedUserId: vendor.userId,
    });
  },
};
