/**
 * Organization service handling Super Admin tenant provisioning, plan/unit-limit
 * changes, suspension/reactivation, and Agency Admin branding/currency settings.
 */
import type {
  CurrencyCode,
  FinancialSettings,
  Invite,
  MaintenanceSettings,
  Organization,
  PlanType,
  TicketUrgency,
  User,
} from '@/src/domain/types';
import { ValidationError } from '@/src/lib/errors';
import {
  DEFAULT_FINANCIAL_SETTINGS,
  getOrgFinancialSettings,
} from '@/src/lib/financialSettings';
import { hashPassword } from '@/src/lib/hash';
import { generateId, generateToken } from '@/src/lib/id';
import { DEFAULT_BILLING_SETTINGS } from '@/src/lib/invoiceStatus';
import {
  DEFAULT_MAINTENANCE_SETTINGS,
  getOrgMaintenanceSettings,
} from '@/src/lib/maintenanceSettings';
import {
  buildingRepository,
  inviteRepository,
  organizationRepository,
  unitRepository,
  userRepository,
} from '@/src/repositories';
import { auditService } from './auditService';
import { eventBus } from './eventBus';
import { assertCan } from './permissionService';

export interface OrganizationSummary {
  organization: Organization;
  buildingCount: number;
  activeUnitCount: number;
  userCount: number;
}

export interface CreateOrganizationInput {
  name: string;
  currency: CurrencyCode;
  plan: PlanType;
  unitLimit: number;
  brandColor?: string;
  adminName: string;
  adminEmail: string;
}

export const organizationService = {
  listAllWithMetrics(actor: User): OrganizationSummary[] {
    assertCan(actor, 'view', 'platform_organizations');
    const orgs = organizationRepository.findAll();
    return orgs.map((organization) => ({
      organization,
      buildingCount: buildingRepository.findAll(organization.id).length,
      activeUnitCount: unitRepository.countActive(organization.id),
      userCount: userRepository.findAll(organization.id).length,
    }));
  },

  createOrganization(
    actor: User,
    input: CreateOrganizationInput
  ): { organization: Organization; adminUser: User; invite: Invite; invitePath: string } {
    assertCan(actor, 'create', 'platform_organizations');

    const name = input.name.trim();
    const adminName = input.adminName.trim();
    const adminEmail = input.adminEmail.trim().toLowerCase();

    if (!name) {
      throw new ValidationError('Organization name is required.');
    }
    if (!adminName) {
      throw new ValidationError('Initial agency admin name is required.');
    }
    if (!adminEmail || !adminEmail.includes('@')) {
      throw new ValidationError('A valid agency admin email is required.');
    }
    if (!Number.isInteger(input.unitLimit) || input.unitLimit < 1) {
      throw new ValidationError('Unit limit must be a positive whole number.');
    }

    if (userRepository.findByEmailForAuth(adminEmail)) {
      throw new ValidationError(`A user with email "${adminEmail}" already exists.`);
    }

    const now = new Date().toISOString();
    const orgId = generateId('org');
    const organization = organizationRepository.create({
      id: orgId,
      name,
      logo: '',
      brandColor: input.brandColor || '#0f766e',
      currency: input.currency,
      locale: input.currency === 'AED' ? 'en-AE' : 'en-US',
      plan: input.plan,
      unitLimit: input.unitLimit,
      status: 'ACTIVE',
      createdAt: now,
      ...DEFAULT_BILLING_SETTINGS,
      ...DEFAULT_MAINTENANCE_SETTINGS,
      ...DEFAULT_FINANCIAL_SETTINGS,
    });

    const adminUser = userRepository.create(
      {
        id: generateId('usr'),
        organizationId: orgId,
        name: adminName,
        email: adminEmail,
        phone: '',
        role: 'AGENCY_ADMIN',
        passwordHash: hashPassword(generateToken('tmp')),
        status: 'INVITED',
        assignedBuildingIds: [],
        language: 'en',
        createdAt: now,
      },
      orgId
    );

    const token = generateToken('inv');
    const invite = inviteRepository.create(
      {
        id: generateId('inv'),
        organizationId: orgId,
        email: adminEmail,
        role: 'AGENCY_ADMIN',
        token,
        assignedBuildingIds: [],
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
        acceptedAt: null,
      },
      orgId
    );

    auditService.record({
      organizationId: orgId,
      actorId: actor.id,
      action: 'CREATE',
      entity: 'ORGANIZATION',
      entityId: orgId,
      before: null,
      after: { name: organization.name, plan: organization.plan, unitLimit: organization.unitLimit },
    });

    eventBus.emit('organization.created', {
      organizationId: orgId,
      entityId: orgId,
      actorId: actor.id,
      data: { name: organization.name, plan: organization.plan, unitLimit: organization.unitLimit },
    });

    eventBus.emit('user.invited', {
      organizationId: orgId,
      entityId: adminUser.id,
      actorId: actor.id,
      data: { email: adminEmail, role: 'AGENCY_ADMIN', inviteId: invite.id },
    });

    return {
      organization,
      adminUser,
      invite,
      invitePath: `/invite/${token}`,
    };
  },

  updatePlanAndLimit(
    actor: User,
    organizationId: string,
    plan: PlanType,
    unitLimit: number
  ): Organization {
    assertCan(actor, 'update', 'platform_organizations');
    const existing = organizationRepository.findById(organizationId);
    if (!existing) {
      throw new ValidationError('Organization not found.');
    }
    if (!Number.isInteger(unitLimit) || unitLimit < 1) {
      throw new ValidationError('Unit limit must be at least 1.');
    }

    const updated = organizationRepository.update(organizationId, { plan, unitLimit });

    auditService.record({
      organizationId,
      actorId: actor.id,
      action: 'UPDATE',
      entity: 'ORGANIZATION',
      entityId: organizationId,
      before: { plan: existing.plan, unitLimit: existing.unitLimit },
      after: { plan: updated.plan, unitLimit: updated.unitLimit },
    });

    eventBus.emit('organization.updated', {
      organizationId,
      entityId: organizationId,
      actorId: actor.id,
      data: { plan: updated.plan, unitLimit: updated.unitLimit },
    });

    return updated;
  },

  suspendOrganization(actor: User, organizationId: string): Organization {
    assertCan(actor, 'manage_orgs', 'platform_organizations');
    const existing = organizationRepository.findById(organizationId);
    if (!existing) {
      throw new ValidationError('Organization not found.');
    }
    const updated = organizationRepository.update(organizationId, { status: 'SUSPENDED' });

    auditService.record({
      organizationId,
      actorId: actor.id,
      action: 'SUSPEND',
      entity: 'ORGANIZATION',
      entityId: organizationId,
      before: { status: existing.status },
      after: { status: 'SUSPENDED' },
    });

    eventBus.emit('organization.suspended', {
      organizationId,
      entityId: organizationId,
      actorId: actor.id,
      data: { name: existing.name },
    });

    return updated;
  },

  reactivateOrganization(actor: User, organizationId: string): Organization {
    assertCan(actor, 'manage_orgs', 'platform_organizations');
    const existing = organizationRepository.findById(organizationId);
    if (!existing) {
      throw new ValidationError('Organization not found.');
    }
    const updated = organizationRepository.update(organizationId, { status: 'ACTIVE' });

    auditService.record({
      organizationId,
      actorId: actor.id,
      action: 'REACTIVATE',
      entity: 'ORGANIZATION',
      entityId: organizationId,
      before: { status: existing.status },
      after: { status: 'ACTIVE' },
    });

    eventBus.emit('organization.reactivated', {
      organizationId,
      entityId: organizationId,
      actorId: actor.id,
      data: { name: existing.name },
    });

    return updated;
  },

  getCurrentOrganization(actor: User): Organization {
    const org = organizationRepository.findById(actor.organizationId);
    if (!org) {
      throw new ValidationError('Organization not found.');
    }
    return org;
  },

  getMaintenanceSettings(actor: User): MaintenanceSettings {
    const org = organizationRepository.findById(actor.organizationId);
    return getOrgMaintenanceSettings(org);
  },

  getFinancialSettings(actor: User): FinancialSettings {
    const org = organizationRepository.findById(actor.organizationId);
    return getOrgFinancialSettings(org);
  },

  updateProfile(
    actor: User,
    patch: Partial<
      Pick<Organization, 'name' | 'logo' | 'brandColor' | 'currency' | 'locale' | 'defaultLanguage'>
    >
  ): Organization {
    assertCan(actor, 'manage_settings', 'organization');
    const existing = organizationRepository.findById(actor.organizationId);
    if (!existing) {
      throw new ValidationError('Organization not found.');
    }

    const nextName = patch.name !== undefined ? patch.name.trim() : existing.name;
    if (!nextName) {
      throw new ValidationError('Organization name cannot be empty.');
    }

    const updated = organizationRepository.update(actor.organizationId, {
      name: nextName,
      logo: patch.logo !== undefined ? patch.logo : existing.logo,
      brandColor: patch.brandColor ?? existing.brandColor,
      currency: patch.currency ?? existing.currency,
      locale: patch.locale ?? existing.locale,
      defaultLanguage: patch.defaultLanguage ?? existing.defaultLanguage ?? 'en',
    });

    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'UPDATE',
      entity: 'ORGANIZATION',
      entityId: actor.organizationId,
      before: {
        name: existing.name,
        brandColor: existing.brandColor,
        currency: existing.currency,
        locale: existing.locale,
        defaultLanguage: existing.defaultLanguage ?? 'en',
      },
      after: {
        name: updated.name,
        brandColor: updated.brandColor,
        currency: updated.currency,
        locale: updated.locale,
        defaultLanguage: updated.defaultLanguage ?? 'en',
      },
    });

    eventBus.emit('organization.updated', {
      organizationId: actor.organizationId,
      entityId: actor.organizationId,
      actorId: actor.id,
      data: {
        name: updated.name,
        currency: updated.currency,
        brandColor: updated.brandColor,
      },
    });

    return updated;
  },

  updateMaintenanceSettings(actor: User, input: MaintenanceSettings): MaintenanceSettings {
    assertCan(actor, 'manage_settings', 'organization');
    const existing = organizationRepository.findById(actor.organizationId);
    if (!existing) {
      throw new ValidationError('Organization not found.');
    }

    const urgencies: TicketUrgency[] = ['LOW', 'MEDIUM', 'HIGH', 'EMERGENCY'];
    for (const u of urgencies) {
      const rule = input.maintenanceSla[u];
      if (!rule || rule.responseHours < 1 || rule.resolutionHours < rule.responseHours) {
        throw new ValidationError(
          `SLA for ${u} must have response >= 1h and resolution >= response.`
        );
      }
    }

    if (input.approvalReminderHours < 1 || input.approvalEscalationHours <= input.approvalReminderHours || input.approvalExpiryHours <= input.approvalEscalationHours) {
      throw new ValidationError(
        'Approval timings must satisfy 1 <= reminder < escalation < expiry hours.'
      );
    }
    if (input.reapprovalOverrunPercent < 0 || input.reapprovalOverrunPercent > 100) {
      throw new ValidationError('Re-approval overrun threshold must be between 0% and 100%.');
    }
    if (input.vendorOfferExpiryHours < 1) {
      throw new ValidationError('Vendor offer expiry must be at least 1 hour.');
    }
    if (input.autoCloseCompletedHours < 1) {
      throw new ValidationError('Auto-close delay must be at least 1 hour.');
    }

    const cleanKeywords = Array.from(
      new Set(input.emergencyKeywords.map((k) => k.trim()).filter(Boolean))
    );
    if (cleanKeywords.length === 0) {
      throw new ValidationError('Keep at least one emergency safety keyword configured.');
    }

    const clean: MaintenanceSettings = {
      maintenanceSla: {
        EMERGENCY: {
          responseHours: Math.round(input.maintenanceSla.EMERGENCY.responseHours),
          resolutionHours: Math.round(input.maintenanceSla.EMERGENCY.resolutionHours),
        },
        HIGH: {
          responseHours: Math.round(input.maintenanceSla.HIGH.responseHours),
          resolutionHours: Math.round(input.maintenanceSla.HIGH.resolutionHours),
        },
        MEDIUM: {
          responseHours: Math.round(input.maintenanceSla.MEDIUM.responseHours),
          resolutionHours: Math.round(input.maintenanceSla.MEDIUM.resolutionHours),
        },
        LOW: {
          responseHours: Math.round(input.maintenanceSla.LOW.responseHours),
          resolutionHours: Math.round(input.maintenanceSla.LOW.resolutionHours),
        },
      },
      approvalReminderHours: Math.round(input.approvalReminderHours),
      approvalEscalationHours: Math.round(input.approvalEscalationHours),
      approvalExpiryHours: Math.round(input.approvalExpiryHours),
      reapprovalOverrunPercent: Number(input.reapprovalOverrunPercent),
      vendorOfferExpiryHours: Math.round(input.vendorOfferExpiryHours),
      vendorOfferReminderHours: Math.max(1, Math.round(input.vendorOfferReminderHours)),
      autoCloseCompletedHours: Math.round(input.autoCloseCompletedHours),
      emergencyKeywords: cleanKeywords,
      emergencyPhone: input.emergencyPhone.trim() || DEFAULT_MAINTENANCE_SETTINGS.emergencyPhone,
    };

    const before = getOrgMaintenanceSettings(existing);
    organizationRepository.update(actor.organizationId, clean);

    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'UPDATE',
      entity: 'ORGANIZATION',
      entityId: actor.organizationId,
      before: { maintenanceSettings: before },
      after: { maintenanceSettings: clean },
    });

    eventBus.emit('organization.updated', {
      organizationId: actor.organizationId,
      entityId: actor.organizationId,
      actorId: actor.id,
      data: { updatedSection: 'maintenanceSettings' },
    });

    return clean;
  },

  updateFinancialSettings(actor: User, input: FinancialSettings): FinancialSettings {
    assertCan(actor, 'manage_settings', 'organization');
    const existing = organizationRepository.findById(actor.organizationId);
    if (!existing) {
      throw new ValidationError('Organization not found.');
    }

    if (
      !Number.isInteger(input.statementDayOfMonth) ||
      input.statementDayOfMonth < 1 ||
      input.statementDayOfMonth > 28
    ) {
      throw new ValidationError('Statement generation day must be between 1 and 28.');
    }
    if (!Number.isInteger(input.minimumPayoutMinor) || input.minimumPayoutMinor < 0) {
      throw new ValidationError('Minimum payout amount must be a non-negative integer.');
    }
    if (
      !Number.isInteger(input.fiscalYearStartMonth) ||
      input.fiscalYearStartMonth < 1 ||
      input.fiscalYearStartMonth > 12
    ) {
      throw new ValidationError('Fiscal year start month must be between 1 and 12.');
    }

    const clean: FinancialSettings = {
      statementDayOfMonth: Math.round(input.statementDayOfMonth),
      minimumPayoutMinor: Math.round(input.minimumPayoutMinor),
      payoutHoldIfNegative: Boolean(input.payoutHoldIfNegative),
      autoGenerateDraftStatements: Boolean(input.autoGenerateDraftStatements),
      fiscalYearStartMonth: Math.round(input.fiscalYearStartMonth),
      reportRetentionNote: input.reportRetentionNote.trim() || DEFAULT_FINANCIAL_SETTINGS.reportRetentionNote,
    };

    const before = getOrgFinancialSettings(existing);
    organizationRepository.update(actor.organizationId, clean);

    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'UPDATE',
      entity: 'ORGANIZATION',
      entityId: actor.organizationId,
      before: { financialSettings: before },
      after: { financialSettings: clean },
    });

    eventBus.emit('organization.updated', {
      organizationId: actor.organizationId,
      entityId: actor.organizationId,
      actorId: actor.id,
      data: { updatedSection: 'financialSettings' },
    });

    return clean;
  },
};
