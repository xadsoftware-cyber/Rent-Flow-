/**
 * LocalStorage implementations of all RentFlow repository interfaces.
 * Every tenant-owned repository automatically scopes reads and writes to the
 * active organization ID, preventing cross-organization access by route or ID guess.
 */
import type {
  AccountingPeriod,
  AiCallLog,
  AiFeedback,
  AiSettings,
  ApprovalRequest,
  AssistantConversation,
  AssistantMessage,
  AuditLog,
  Building,
  Cheque,
  CustomFieldDefinition,
  CustomFieldEntity,
  DepositSettlement,
  Document,
  DocumentEntityType,
  DomainEvent,
  ExtractionJob,
  Floor,
  GatewaySession,
  Insight,
  IntegrityCheckRun,
  Invite,
  Invoice,
  Lease,
  LedgerEntry,
  MaintenanceTicket,
  MessageDraft,
  MessageLog,
  Notification,
  NotificationPreference,
  NotificationProfileType,
  Organization,
  OwnerAdjustment,
  OwnerProfile,
  Ownership,
  OwnerStatement,
  PasswordResetToken,
  Payment,
  Payout,
  ProcessedWebhook,
  Receipt,
  RecurringTask,
  SchedulerJobName,
  SchedulerJobRun,
  TenantProfile,
  TicketComment,
  TicketEvent,
  Unit,
  User,
  VendorJob,
  VendorProfile,
} from '@/src/domain/types';
import { TenantIsolationError } from '@/src/lib/errors';
import type {
  IAccountingPeriodRepository,
  IAiCallLogRepository,
  IAiFeedbackRepository,
  IAiSettingsRepository,
  IApprovalRequestRepository,
  IAssistantConversationRepository,
  IAuditLogRepository,
  IBuildingRepository,
  IChequeRepository,
  ICustomFieldRepository,
  IDepositSettlementRepository,
  IDocumentRepository,
  IDomainEventRepository,
  IExtractionJobRepository,
  IFloorRepository,
  IGatewaySessionRepository,
  IInsightRepository,
  IIntegrityCheckRepository,
  IInviteRepository,
  IInvoiceRepository,
  ILeaseRepository,
  ILedgerRepository,
  IMaintenanceTicketRepository,
  IMessageDraftRepository,
  IMessageLogRepository,
  INotificationPreferenceRepository,
  INotificationRepository,
  IOrganizationRepository,
  IOwnerAdjustmentRepository,
  IOwnerRepository,
  IOwnershipRepository,
  IOwnerStatementRepository,
  IPasswordResetRepository,
  IPaymentRepository,
  IPayoutRepository,
  IProcessedWebhookRepository,
  IReceiptRepository,
  IRecurringTaskRepository,
  ISchedulerRepository,
  ITenantRepository,
  ITicketCommentRepository,
  ITicketEventRepository,
  IUnitRepository,
  IUserRepository,
  IVendorJobRepository,
  IVendorRepository,
} from './interfaces';
import { readDatabase, writeDatabase, type RentFlowDatabase } from './storageEngine';
import { resolveScopedOrganizationId } from './tenantScope';

function getDb(): RentFlowDatabase {
  const db = readDatabase();
  if (!db) {
    throw new Error('RentFlow database is not initialized.');
  }
  return db;
}

export class LocalOrganizationRepository implements IOrganizationRepository {
  findAll(): Organization[] {
    return [...getDb().organizations];
  }

  findById(id: string): Organization | null {
    return getDb().organizations.find((o) => o.id === id) ?? null;
  }

  create(org: Organization): Organization {
    const db = getDb();
    db.organizations.push(org);
    writeDatabase(db);
    return org;
  }

  update(id: string, patch: Partial<Organization>): Organization {
    const db = getDb();
    const index = db.organizations.findIndex((o) => o.id === id);
    if (index === -1) {
      throw new TenantIsolationError('Organization not found.');
    }
    const updated = { ...db.organizations[index], ...patch, id };
    db.organizations[index] = updated;
    writeDatabase(db);
    return updated;
  }
}

export class LocalUserRepository implements IUserRepository {
  findAll(organizationId?: string): User[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return getDb().users.filter((u) => u.organizationId === orgId);
  }

  findById(id: string, organizationId?: string): User | null {
    const orgId = resolveScopedOrganizationId(organizationId);
    return getDb().users.find((u) => u.id === id && u.organizationId === orgId) ?? null;
  }

  findByEmailForAuth(email: string): User | null {
    const normalized = email.trim().toLowerCase();
    return getDb().users.find((u) => u.email.toLowerCase() === normalized) ?? null;
  }

  findByIdForAuth(id: string): User | null {
    return getDb().users.find((u) => u.id === id) ?? null;
  }

  create(user: User, organizationId?: string): User {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    const scopedUser: User = { ...user, organizationId: orgId };
    db.users.push(scopedUser);
    writeDatabase(db);
    return scopedUser;
  }

  update(id: string, patch: Partial<User>, organizationId?: string): User {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    const index = db.users.findIndex((u) => u.id === id && u.organizationId === orgId);
    if (index === -1) {
      throw new TenantIsolationError('User not found in active organization.');
    }
    const updated: User = { ...db.users[index], ...patch, id, organizationId: orgId };
    db.users[index] = updated;
    writeDatabase(db);
    return updated;
  }

  updatePasswordForAuth(id: string, passwordHash: string): User {
    const db = getDb();
    const index = db.users.findIndex((u) => u.id === id);
    if (index === -1) {
      throw new TenantIsolationError('User not found.');
    }
    const updated: User = { ...db.users[index], passwordHash, status: 'ACTIVE' };
    db.users[index] = updated;
    writeDatabase(db);
    return updated;
  }
}

export class LocalBuildingRepository implements IBuildingRepository {
  findAll(organizationId?: string): Building[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return getDb().buildings.filter((b) => b.organizationId === orgId);
  }

  findById(id: string, organizationId?: string): Building | null {
    const orgId = resolveScopedOrganizationId(organizationId);
    return getDb().buildings.find((b) => b.id === id && b.organizationId === orgId) ?? null;
  }

  create(building: Building, organizationId?: string): Building {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    const scoped: Building = { ...building, organizationId: orgId };
    db.buildings.push(scoped);
    writeDatabase(db);
    return scoped;
  }

  update(id: string, patch: Partial<Building>, organizationId?: string): Building {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    const index = db.buildings.findIndex((b) => b.id === id && b.organizationId === orgId);
    if (index === -1) {
      throw new TenantIsolationError('Building not found in active organization.');
    }
    const updated: Building = { ...db.buildings[index], ...patch, id, organizationId: orgId };
    db.buildings[index] = updated;
    writeDatabase(db);
    return updated;
  }
}

export class LocalFloorRepository implements IFloorRepository {
  findAll(organizationId?: string): Floor[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return getDb()
      .floors.filter((f) => f.organizationId === orgId)
      .sort((a, b) => a.number - b.number);
  }

  findAllByBuilding(buildingId: string, organizationId?: string): Floor[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return getDb()
      .floors.filter((f) => f.organizationId === orgId && f.buildingId === buildingId)
      .sort((a, b) => a.number - b.number);
  }

  findById(id: string, organizationId?: string): Floor | null {
    const orgId = resolveScopedOrganizationId(organizationId);
    return getDb().floors.find((f) => f.id === id && f.organizationId === orgId) ?? null;
  }

  create(floor: Floor, organizationId?: string): Floor {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    const scoped: Floor = { ...floor, organizationId: orgId };
    db.floors.push(scoped);
    writeDatabase(db);
    return scoped;
  }

  update(id: string, patch: Partial<Floor>, organizationId?: string): Floor {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    const index = db.floors.findIndex((f) => f.id === id && f.organizationId === orgId);
    if (index === -1) {
      throw new TenantIsolationError('Floor not found in active organization.');
    }
    const updated: Floor = { ...db.floors[index], ...patch, id, organizationId: orgId };
    db.floors[index] = updated;
    writeDatabase(db);
    return updated;
  }

  updateMany(floors: Floor[], organizationId?: string): Floor[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    const byId = new Map(floors.map((f) => [f.id, { ...f, organizationId: orgId }]));
    db.floors = db.floors.map((existing) => {
      if (existing.organizationId !== orgId) {
        return existing;
      }
      return byId.get(existing.id) ?? existing;
    });
    writeDatabase(db);
    return floors;
  }

  delete(id: string, organizationId?: string): void {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    const index = db.floors.findIndex((f) => f.id === id && f.organizationId === orgId);
    if (index === -1) {
      throw new TenantIsolationError('Floor not found in active organization.');
    }
    db.floors.splice(index, 1);
    writeDatabase(db);
  }
}

export class LocalUnitRepository implements IUnitRepository {
  findAll(organizationId?: string): Unit[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return getDb().units.filter((u) => u.organizationId === orgId);
  }

  findAllByBuilding(buildingId: string, organizationId?: string): Unit[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return getDb().units.filter((u) => u.organizationId === orgId && u.buildingId === buildingId);
  }

  findAllByFloor(floorId: string, organizationId?: string): Unit[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return getDb().units.filter((u) => u.organizationId === orgId && u.floorId === floorId);
  }

  findById(id: string, organizationId?: string): Unit | null {
    const orgId = resolveScopedOrganizationId(organizationId);
    return getDb().units.find((u) => u.id === id && u.organizationId === orgId) ?? null;
  }

  countActive(organizationId?: string): number {
    const orgId = resolveScopedOrganizationId(organizationId);
    return getDb().units.filter((u) => u.organizationId === orgId && !u.archived).length;
  }

  create(unit: Unit, organizationId?: string): Unit {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    const scoped: Unit = { ...unit, organizationId: orgId };
    db.units.push(scoped);
    writeDatabase(db);
    return scoped;
  }

  createMany(units: Unit[], organizationId?: string): Unit[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    const scoped = units.map((u) => ({ ...u, organizationId: orgId }));
    db.units.push(...scoped);
    writeDatabase(db);
    return scoped;
  }

  update(id: string, patch: Partial<Unit>, organizationId?: string): Unit {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    const index = db.units.findIndex((u) => u.id === id && u.organizationId === orgId);
    if (index === -1) {
      throw new TenantIsolationError('Unit not found in active organization.');
    }
    const updated: Unit = { ...db.units[index], ...patch, id, organizationId: orgId };
    db.units[index] = updated;
    writeDatabase(db);
    return updated;
  }
}

export class LocalCustomFieldRepository implements ICustomFieldRepository {
  findAll(entity?: CustomFieldEntity, organizationId?: string): CustomFieldDefinition[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return getDb().customFields.filter(
      (f) => f.organizationId === orgId && (!entity || f.entity === entity)
    );
  }

  findById(id: string, organizationId?: string): CustomFieldDefinition | null {
    const orgId = resolveScopedOrganizationId(organizationId);
    return getDb().customFields.find((f) => f.id === id && f.organizationId === orgId) ?? null;
  }

  create(field: CustomFieldDefinition, organizationId?: string): CustomFieldDefinition {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    const scoped: CustomFieldDefinition = { ...field, organizationId: orgId };
    db.customFields.push(scoped);
    writeDatabase(db);
    return scoped;
  }

  update(
    id: string,
    patch: Partial<CustomFieldDefinition>,
    organizationId?: string
  ): CustomFieldDefinition {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    const index = db.customFields.findIndex((f) => f.id === id && f.organizationId === orgId);
    if (index === -1) {
      throw new TenantIsolationError('Custom field not found in active organization.');
    }
    const updated: CustomFieldDefinition = {
      ...db.customFields[index],
      ...patch,
      id,
      organizationId: orgId,
    };
    db.customFields[index] = updated;
    writeDatabase(db);
    return updated;
  }

  delete(id: string, organizationId?: string): void {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    const index = db.customFields.findIndex((f) => f.id === id && f.organizationId === orgId);
    if (index === -1) {
      throw new TenantIsolationError('Custom field not found in active organization.');
    }
    db.customFields.splice(index, 1);
    writeDatabase(db);
  }
}

export class LocalInviteRepository implements IInviteRepository {
  findAll(organizationId?: string): Invite[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return getDb().invites.filter((i) => i.organizationId === orgId);
  }

  findByToken(token: string): Invite | null {
    return getDb().invites.find((i) => i.token === token) ?? null;
  }

  create(invite: Invite, organizationId?: string): Invite {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    const scoped: Invite = { ...invite, organizationId: orgId };
    db.invites.push(scoped);
    writeDatabase(db);
    return scoped;
  }

  markAccepted(id: string, acceptedAt: string): Invite {
    const db = getDb();
    const index = db.invites.findIndex((i) => i.id === id);
    if (index === -1) {
      throw new TenantIsolationError('Invite not found.');
    }
    const updated: Invite = { ...db.invites[index], acceptedAt };
    db.invites[index] = updated;
    writeDatabase(db);
    return updated;
  }
}

export class LocalPasswordResetRepository implements IPasswordResetRepository {
  findByToken(token: string): PasswordResetToken | null {
    return getDb().passwordResets.find((r) => r.token === token) ?? null;
  }

  create(reset: PasswordResetToken): PasswordResetToken {
    const db = getDb();
    db.passwordResets.push(reset);
    writeDatabase(db);
    return reset;
  }

  markUsed(id: string, usedAt: string): PasswordResetToken {
    const db = getDb();
    const index = db.passwordResets.findIndex((r) => r.id === id);
    if (index === -1) {
      throw new TenantIsolationError('Password reset token not found.');
    }
    const updated: PasswordResetToken = { ...db.passwordResets[index], usedAt };
    db.passwordResets[index] = updated;
    writeDatabase(db);
    return updated;
  }
}

export class LocalAuditLogRepository implements IAuditLogRepository {
  findAll(organizationId?: string): AuditLog[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return getDb()
      .auditLogs.filter((l) => l.organizationId === orgId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  create(entry: AuditLog, organizationId?: string): AuditLog {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    const scoped: AuditLog = { ...entry, organizationId: orgId };
    db.auditLogs.push(scoped);
    writeDatabase(db);
    return scoped;
  }
}

export class LocalDomainEventRepository implements IDomainEventRepository {
  findAll(organizationId?: string): DomainEvent[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return getDb()
      .domainEvents.filter((e) => e.organizationId === orgId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  create(event: DomainEvent, organizationId?: string): DomainEvent {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    const scoped: DomainEvent = { ...event, organizationId: orgId };
    db.domainEvents.push(scoped);
    writeDatabase(db);
    return scoped;
  }
}

// =====================================
// STEP 2 REPOSITORY IMPLEMENTATIONS
// =====================================

export class LocalTenantRepository implements ITenantRepository {
  findAll(organizationId?: string): TenantProfile[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return getDb().tenants.filter((t) => t.organizationId === orgId);
  }

  findById(id: string, organizationId?: string): TenantProfile | null {
    const orgId = resolveScopedOrganizationId(organizationId);
    return getDb().tenants.find((t) => t.id === id && t.organizationId === orgId) ?? null;
  }

  findByUserId(userId: string, organizationId?: string): TenantProfile | null {
    const orgId = resolveScopedOrganizationId(organizationId);
    return getDb().tenants.find((t) => t.userId === userId && t.organizationId === orgId) ?? null;
  }

  findByEmail(email: string, organizationId?: string): TenantProfile | null {
    const orgId = resolveScopedOrganizationId(organizationId);
    const normalized = email.trim().toLowerCase();
    return (
      getDb().tenants.find(
        (t) => t.organizationId === orgId && t.email.toLowerCase() === normalized
      ) ?? null
    );
  }

  create(profile: TenantProfile, organizationId?: string): TenantProfile {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    const scoped: TenantProfile = { ...profile, organizationId: orgId };
    db.tenants.push(scoped);
    writeDatabase(db);
    return scoped;
  }

  update(id: string, patch: Partial<TenantProfile>, organizationId?: string): TenantProfile {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    const index = db.tenants.findIndex((t) => t.id === id && t.organizationId === orgId);
    if (index === -1) {
      throw new TenantIsolationError('Tenant profile not found in active organization.');
    }
    const updated: TenantProfile = { ...db.tenants[index], ...patch, id, organizationId: orgId };
    db.tenants[index] = updated;
    writeDatabase(db);
    return updated;
  }
}

export class LocalOwnerRepository implements IOwnerRepository {
  findAll(organizationId?: string): OwnerProfile[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return getDb().owners.filter((o) => o.organizationId === orgId);
  }

  findById(id: string, organizationId?: string): OwnerProfile | null {
    const orgId = resolveScopedOrganizationId(organizationId);
    return getDb().owners.find((o) => o.id === id && o.organizationId === orgId) ?? null;
  }

  findByUserId(userId: string, organizationId?: string): OwnerProfile | null {
    const orgId = resolveScopedOrganizationId(organizationId);
    return getDb().owners.find((o) => o.userId === userId && o.organizationId === orgId) ?? null;
  }

  findByEmail(email: string, organizationId?: string): OwnerProfile | null {
    const orgId = resolveScopedOrganizationId(organizationId);
    const normalized = email.trim().toLowerCase();
    return (
      getDb().owners.find(
        (o) => o.organizationId === orgId && o.email.toLowerCase() === normalized
      ) ?? null
    );
  }

  create(profile: OwnerProfile, organizationId?: string): OwnerProfile {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    const scoped: OwnerProfile = { ...profile, organizationId: orgId };
    db.owners.push(scoped);
    writeDatabase(db);
    return scoped;
  }

  update(id: string, patch: Partial<OwnerProfile>, organizationId?: string): OwnerProfile {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    const index = db.owners.findIndex((o) => o.id === id && o.organizationId === orgId);
    if (index === -1) {
      throw new TenantIsolationError('Owner profile not found in active organization.');
    }
    const updated: OwnerProfile = { ...db.owners[index], ...patch, id, organizationId: orgId };
    db.owners[index] = updated;
    writeDatabase(db);
    return updated;
  }
}

export class LocalVendorRepository implements IVendorRepository {
  findAll(organizationId?: string): VendorProfile[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return getDb().vendors.filter((v) => v.organizationId === orgId);
  }

  findById(id: string, organizationId?: string): VendorProfile | null {
    const orgId = resolveScopedOrganizationId(organizationId);
    return getDb().vendors.find((v) => v.id === id && v.organizationId === orgId) ?? null;
  }

  findByUserId(userId: string, organizationId?: string): VendorProfile | null {
    const orgId = resolveScopedOrganizationId(organizationId);
    return getDb().vendors.find((v) => v.userId === userId && v.organizationId === orgId) ?? null;
  }

  findByEmail(email: string, organizationId?: string): VendorProfile | null {
    const orgId = resolveScopedOrganizationId(organizationId);
    const normalized = email.trim().toLowerCase();
    return (
      getDb().vendors.find(
        (v) => v.organizationId === orgId && v.email.toLowerCase() === normalized
      ) ?? null
    );
  }

  create(profile: VendorProfile, organizationId?: string): VendorProfile {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    const scoped: VendorProfile = { ...profile, organizationId: orgId };
    db.vendors.push(scoped);
    writeDatabase(db);
    return scoped;
  }

  update(id: string, patch: Partial<VendorProfile>, organizationId?: string): VendorProfile {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    const index = db.vendors.findIndex((v) => v.id === id && v.organizationId === orgId);
    if (index === -1) {
      throw new TenantIsolationError('Vendor profile not found in active organization.');
    }
    const updated: VendorProfile = { ...db.vendors[index], ...patch, id, organizationId: orgId };
    db.vendors[index] = updated;
    writeDatabase(db);
    return updated;
  }
}

export class LocalOwnershipRepository implements IOwnershipRepository {
  findAll(organizationId?: string): Ownership[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return getDb().ownerships.filter((o) => o.organizationId === orgId);
  }

  findAllByUnit(
    unitId: string,
    includeHistorical = false,
    organizationId?: string
  ): Ownership[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return getDb().ownerships.filter(
      (o) =>
        o.organizationId === orgId &&
        o.unitId === unitId &&
        (includeHistorical || !o.endDate)
    );
  }

  findAllByOwner(
    ownerId: string,
    includeHistorical = false,
    organizationId?: string
  ): Ownership[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return getDb().ownerships.filter(
      (o) =>
        o.organizationId === orgId &&
        o.ownerId === ownerId &&
        (includeHistorical || !o.endDate)
    );
  }

  create(ownership: Ownership, organizationId?: string): Ownership {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    const scoped: Ownership = { ...ownership, organizationId: orgId };
    db.ownerships.push(scoped);
    writeDatabase(db);
    return scoped;
  }

  update(id: string, patch: Partial<Ownership>, organizationId?: string): Ownership {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    const index = db.ownerships.findIndex((o) => o.id === id && o.organizationId === orgId);
    if (index === -1) {
      throw new TenantIsolationError('Ownership record not found in active organization.');
    }
    const updated: Ownership = { ...db.ownerships[index], ...patch, id, organizationId: orgId };
    db.ownerships[index] = updated;
    writeDatabase(db);
    return updated;
  }
}

export class LocalLeaseRepository implements ILeaseRepository {
  findAll(organizationId?: string): Lease[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return getDb().leases.filter((l) => l.organizationId === orgId);
  }

  findAllByUnit(unitId: string, organizationId?: string): Lease[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return getDb().leases.filter((l) => l.organizationId === orgId && l.unitId === unitId);
  }

  findAllByTenant(tenantId: string, organizationId?: string): Lease[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return getDb().leases.filter((l) => l.organizationId === orgId && l.tenantId === tenantId);
  }

  findById(id: string, organizationId?: string): Lease | null {
    const orgId = resolveScopedOrganizationId(organizationId);
    return getDb().leases.find((l) => l.id === id && l.organizationId === orgId) ?? null;
  }

  create(lease: Lease, organizationId?: string): Lease {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    const scoped: Lease = { ...lease, organizationId: orgId };
    db.leases.push(scoped);
    writeDatabase(db);
    return scoped;
  }

  update(id: string, patch: Partial<Lease>, organizationId?: string): Lease {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    const index = db.leases.findIndex((l) => l.id === id && l.organizationId === orgId);
    if (index === -1) {
      throw new TenantIsolationError('Lease not found in active organization.');
    }
    const updated: Lease = { ...db.leases[index], ...patch, id, organizationId: orgId };
    db.leases[index] = updated;
    writeDatabase(db);
    return updated;
  }
}

export class LocalInvoiceRepository implements IInvoiceRepository {
  findAll(organizationId?: string): Invoice[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return getDb().invoices.filter((i) => i.organizationId === orgId);
  }

  findAllByLease(leaseId: string, organizationId?: string): Invoice[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return getDb()
      .invoices.filter((i) => i.organizationId === orgId && i.leaseId === leaseId)
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  }

  findAllByTenant(tenantId: string, organizationId?: string): Invoice[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return getDb()
      .invoices.filter((i) => i.organizationId === orgId && i.tenantId === tenantId)
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  }

  findById(id: string, organizationId?: string): Invoice | null {
    const orgId = resolveScopedOrganizationId(organizationId);
    return getDb().invoices.find((i) => i.id === id && i.organizationId === orgId) ?? null;
  }

  findByIdempotencyKey(key: string, organizationId?: string): Invoice | null {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (
      getDb().invoices.find((i) => i.organizationId === orgId && i.idempotencyKey === key) ?? null
    );
  }

  nextInvoiceNumber(year: number, organizationId?: string): string {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    const idx = db.invoiceSequences.findIndex(
      (s) => s.organizationId === orgId && s.year === year
    );
    let nextNum = 1;
    if (idx === -1) {
      db.invoiceSequences.push({ organizationId: orgId, year, lastNumber: 1 });
    } else {
      nextNum = db.invoiceSequences[idx].lastNumber + 1;
      db.invoiceSequences[idx] = { organizationId: orgId, year, lastNumber: nextNum };
    }
    writeDatabase(db);
    return `INV-${year}-${String(nextNum).padStart(6, '0')}`;
  }

  create(invoice: Invoice, organizationId?: string): Invoice {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    const scoped: Invoice = { ...invoice, organizationId: orgId };
    db.invoices.push(scoped);
    writeDatabase(db);
    return scoped;
  }

  createMany(invoices: Invoice[], organizationId?: string): Invoice[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    const scoped = invoices.map((i) => ({ ...i, organizationId: orgId }));
    db.invoices.push(...scoped);
    writeDatabase(db);
    return scoped;
  }

  update(id: string, patch: Partial<Invoice>, organizationId?: string): Invoice {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    const index = db.invoices.findIndex((i) => i.id === id && i.organizationId === orgId);
    if (index === -1) {
      throw new TenantIsolationError('Invoice not found in active organization.');
    }
    const updated: Invoice = { ...db.invoices[index], ...patch, id, organizationId: orgId };
    db.invoices[index] = updated;
    writeDatabase(db);
    return updated;
  }
}

export class LocalDocumentRepository implements IDocumentRepository {
  findAll(organizationId?: string): Document[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return getDb().documents.filter((d) => d.organizationId === orgId);
  }

  findByEntity(
    entityType: DocumentEntityType,
    entityId: string,
    organizationId?: string
  ): Document[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return getDb()
      .documents.filter(
        (d) =>
          d.organizationId === orgId &&
          d.entityType === entityType &&
          d.entityId === entityId
      )
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  findById(id: string, organizationId?: string): Document | null {
    const orgId = resolveScopedOrganizationId(organizationId);
    return getDb().documents.find((d) => d.id === id && d.organizationId === orgId) ?? null;
  }

  create(doc: Document, organizationId?: string): Document {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    const scoped: Document = { ...doc, organizationId: orgId };
    db.documents.push(scoped);
    writeDatabase(db);
    return scoped;
  }

  delete(id: string, organizationId?: string): void {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    const index = db.documents.findIndex((d) => d.id === id && d.organizationId === orgId);
    if (index === -1) {
      throw new TenantIsolationError('Document not found in active organization.');
    }
    db.documents.splice(index, 1);
    writeDatabase(db);
  }
}

export class LocalNotificationPreferenceRepository
  implements INotificationPreferenceRepository
{
  findByProfile(
    profileType: NotificationProfileType,
    profileId: string,
    organizationId?: string
  ): NotificationPreference | null {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (
      getDb().notificationPreferences.find(
        (p) =>
          p.organizationId === orgId &&
          p.profileType === profileType &&
          p.profileId === profileId
      ) ?? null
    );
  }

  upsert(pref: NotificationPreference, organizationId?: string): NotificationPreference {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    const scoped: NotificationPreference = { ...pref, organizationId: orgId };
    const idx = db.notificationPreferences.findIndex(
      (p) =>
        p.organizationId === orgId &&
        p.profileType === pref.profileType &&
        p.profileId === pref.profileId
    );
    if (idx === -1) {
      db.notificationPreferences.push(scoped);
    } else {
      db.notificationPreferences[idx] = scoped;
    }
    writeDatabase(db);
    return scoped;
  }
}

export class LocalNotificationRepository implements INotificationRepository {
  findAllForUser(userId: string, organizationId?: string): Notification[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return getDb()
      .notifications.filter((n) => n.organizationId === orgId && n.userId === userId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  findByDedupeKey(
    userId: string,
    dedupeKey: string,
    organizationId?: string
  ): Notification | null {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (
      getDb().notifications.find(
        (n) =>
          n.organizationId === orgId &&
          n.userId === userId &&
          n.dedupeKey === dedupeKey
      ) ?? null
    );
  }

  create(notification: Notification, organizationId?: string): Notification {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    const scoped: Notification = { ...notification, organizationId: orgId };
    db.notifications.push(scoped);
    writeDatabase(db);
    return scoped;
  }

  markRead(id: string, userId: string, organizationId?: string): Notification {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    const idx = db.notifications.findIndex(
      (n) => n.id === id && n.userId === userId && n.organizationId === orgId
    );
    if (idx === -1) {
      throw new TenantIsolationError('Notification not found.');
    }
    const updated: Notification = { ...db.notifications[idx], read: true };
    db.notifications[idx] = updated;
    writeDatabase(db);
    return updated;
  }

  markAllRead(userId: string, organizationId?: string): void {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    db.notifications = db.notifications.map((n) =>
      n.organizationId === orgId && n.userId === userId ? { ...n, read: true } : n
    );
    writeDatabase(db);
  }
}

export class LocalSchedulerRepository implements ISchedulerRepository {
  findAll(organizationId?: string): SchedulerJobRun[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return getDb().schedulerJobRuns.filter((r) => r.organizationId === orgId);
  }

  findByJobName(jobName: SchedulerJobName, organizationId?: string): SchedulerJobRun | null {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (
      getDb().schedulerJobRuns.find(
        (r) => r.organizationId === orgId && r.jobName === jobName
      ) ?? null
    );
  }

  upsert(run: SchedulerJobRun, organizationId?: string): SchedulerJobRun {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    const scoped: SchedulerJobRun = { ...run, organizationId: orgId };
    const idx = db.schedulerJobRuns.findIndex(
      (r) => r.organizationId === orgId && r.jobName === run.jobName
    );
    if (idx === -1) {
      db.schedulerJobRuns.push(scoped);
    } else {
      db.schedulerJobRuns[idx] = scoped;
    }
    writeDatabase(db);
    return scoped;
  }
}

// =====================================
// STEP 3 REPOSITORY IMPLEMENTATIONS
// =====================================

export class LocalPaymentRepository implements IPaymentRepository {
  findAll(organizationId?: string): Payment[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (getDb().payments ?? [])
      .filter((p) => p.organizationId === orgId)
      .sort((a, b) => new Date(b.receivedAt).getTime() - new Date(a.receivedAt).getTime());
  }

  findAllByInvoice(invoiceId: string, organizationId?: string): Payment[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (getDb().payments ?? [])
      .filter((p) => p.organizationId === orgId && p.invoiceId === invoiceId)
      .sort((a, b) => new Date(b.receivedAt).getTime() - new Date(a.receivedAt).getTime());
  }

  findAllByTenant(tenantId: string, organizationId?: string): Payment[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (getDb().payments ?? [])
      .filter((p) => p.organizationId === orgId && p.tenantId === tenantId)
      .sort((a, b) => new Date(b.receivedAt).getTime() - new Date(a.receivedAt).getTime());
  }

  findById(id: string, organizationId?: string): Payment | null {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (
      (getDb().payments ?? []).find((p) => p.id === id && p.organizationId === orgId) ?? null
    );
  }

  findByGatewayRef(gatewayRef: string, organizationId?: string): Payment | null {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (
      (getDb().payments ?? []).find(
        (p) => p.organizationId === orgId && p.gatewayRef === gatewayRef
      ) ?? null
    );
  }

  findByGatewayRefGlobal(gatewayRef: string): Payment | null {
    return (getDb().payments ?? []).find((p) => p.gatewayRef === gatewayRef) ?? null;
  }

  findByIdempotencyKey(key: string, organizationId?: string): Payment | null {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (
      (getDb().payments ?? []).find(
        (p) => p.organizationId === orgId && p.idempotencyKey === key
      ) ?? null
    );
  }

  create(payment: Payment, organizationId?: string): Payment {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    if (!db.payments) db.payments = [];
    const scoped: Payment = { ...payment, organizationId: orgId };
    db.payments.push(scoped);
    writeDatabase(db);
    return scoped;
  }

  update(id: string, patch: Partial<Payment>, organizationId?: string): Payment {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    if (!db.payments) db.payments = [];
    const idx = db.payments.findIndex((p) => p.id === id && p.organizationId === orgId);
    if (idx === -1) {
      throw new TenantIsolationError('Payment not found in active organization.');
    }
    const updated: Payment = { ...db.payments[idx], ...patch, id, organizationId: orgId };
    db.payments[idx] = updated;
    writeDatabase(db);
    return updated;
  }
}

export class LocalChequeRepository implements IChequeRepository {
  findAll(organizationId?: string): Cheque[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (getDb().cheques ?? [])
      .filter((c) => c.organizationId === orgId)
      .sort((a, b) => b.chequeDate.localeCompare(a.chequeDate));
  }

  findById(id: string, organizationId?: string): Cheque | null {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (
      (getDb().cheques ?? []).find((c) => c.id === id && c.organizationId === orgId) ?? null
    );
  }

  findByPaymentId(paymentId: string, organizationId?: string): Cheque | null {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (
      (getDb().cheques ?? []).find(
        (c) => c.paymentId === paymentId && c.organizationId === orgId
      ) ?? null
    );
  }

  create(cheque: Cheque, organizationId?: string): Cheque {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    if (!db.cheques) db.cheques = [];
    const scoped: Cheque = { ...cheque, organizationId: orgId };
    db.cheques.push(scoped);
    writeDatabase(db);
    return scoped;
  }

  update(id: string, patch: Partial<Cheque>, organizationId?: string): Cheque {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    if (!db.cheques) db.cheques = [];
    const idx = db.cheques.findIndex((c) => c.id === id && c.organizationId === orgId);
    if (idx === -1) {
      throw new TenantIsolationError('Cheque record not found in active organization.');
    }
    const updated: Cheque = { ...db.cheques[idx], ...patch, id, organizationId: orgId };
    db.cheques[idx] = updated;
    writeDatabase(db);
    return updated;
  }
}

export class LocalReceiptRepository implements IReceiptRepository {
  findAll(organizationId?: string): Receipt[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (getDb().receipts ?? [])
      .filter((r) => r.organizationId === orgId)
      .sort((a, b) => new Date(b.issuedAt).getTime() - new Date(a.issuedAt).getTime());
  }

  findAllByInvoice(invoiceId: string, organizationId?: string): Receipt[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (getDb().receipts ?? []).filter(
      (r) => r.organizationId === orgId && r.invoiceId === invoiceId
    );
  }

  findByPaymentId(paymentId: string, organizationId?: string): Receipt | null {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (
      (getDb().receipts ?? []).find(
        (r) => r.organizationId === orgId && r.paymentId === paymentId
      ) ?? null
    );
  }

  findById(id: string, organizationId?: string): Receipt | null {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (
      (getDb().receipts ?? []).find((r) => r.id === id && r.organizationId === orgId) ?? null
    );
  }

  nextReceiptNumber(year: number, organizationId?: string): string {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    if (!db.receiptSequences) db.receiptSequences = [];
    const idx = db.receiptSequences.findIndex(
      (s) => s.organizationId === orgId && s.year === year
    );
    let nextNum = 1;
    if (idx === -1) {
      db.receiptSequences.push({ organizationId: orgId, year, lastNumber: 1 });
    } else {
      nextNum = db.receiptSequences[idx].lastNumber + 1;
      db.receiptSequences[idx] = { organizationId: orgId, year, lastNumber: nextNum };
    }
    writeDatabase(db);
    return `REC-${year}-${String(nextNum).padStart(6, '0')}`;
  }

  create(receipt: Receipt, organizationId?: string): Receipt {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    if (!db.receipts) db.receipts = [];
    const scoped: Receipt = { ...receipt, organizationId: orgId };
    db.receipts.push(scoped);
    writeDatabase(db);
    return scoped;
  }
}

export class LocalLedgerRepository implements ILedgerRepository {
  findAll(organizationId?: string): LedgerEntry[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (getDb().ledgerEntries ?? []).filter((e) => e.organizationId === orgId);
  }

  findByTransactionId(transactionId: string, organizationId?: string): LedgerEntry[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (getDb().ledgerEntries ?? []).filter(
      (e) => e.organizationId === orgId && e.transactionId === transactionId
    );
  }

  findByRef(
    refType: LedgerEntry['refType'],
    refId: string,
    organizationId?: string
  ): LedgerEntry[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (getDb().ledgerEntries ?? []).filter(
      (e) => e.organizationId === orgId && e.refType === refType && e.refId === refId
    );
  }

  appendMany(entries: LedgerEntry[], organizationId?: string): LedgerEntry[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    if (!db.ledgerEntries) db.ledgerEntries = [];
    const scoped = entries.map((e) => ({ ...e, organizationId: orgId }));
    db.ledgerEntries.push(...scoped);
    writeDatabase(db);
    return scoped;
  }
}

export class LocalGatewaySessionRepository implements IGatewaySessionRepository {
  findAll(organizationId?: string): GatewaySession[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (getDb().gatewaySessions ?? []).filter((s) => s.organizationId === orgId);
  }

  findById(id: string, organizationId?: string): GatewaySession | null {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (
      (getDb().gatewaySessions ?? []).find((s) => s.id === id && s.organizationId === orgId) ??
      null
    );
  }

  findByIdGlobal(id: string): GatewaySession | null {
    return (getDb().gatewaySessions ?? []).find((s) => s.id === id) ?? null;
  }

  findByInvoiceId(invoiceId: string, organizationId?: string): GatewaySession[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (getDb().gatewaySessions ?? []).filter(
      (s) => s.organizationId === orgId && s.invoiceId === invoiceId
    );
  }

  findActiveByInvoice(invoiceId: string, organizationId?: string): GatewaySession[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    const nowMs = Date.now();
    return (getDb().gatewaySessions ?? []).filter(
      (s) =>
        s.organizationId === orgId &&
        s.invoiceId === invoiceId &&
        ((s.status === 'OPEN' && new Date(s.expiresAt).getTime() > nowMs) ||
          s.status === 'PENDING_CONFIRMATION')
    );
  }

  create(session: GatewaySession, organizationId?: string): GatewaySession {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    if (!db.gatewaySessions) db.gatewaySessions = [];
    const scoped: GatewaySession = { ...session, organizationId: orgId };
    db.gatewaySessions.push(scoped);
    writeDatabase(db);
    return scoped;
  }

  update(id: string, patch: Partial<GatewaySession>, organizationId?: string): GatewaySession {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    if (!db.gatewaySessions) db.gatewaySessions = [];
    const idx = db.gatewaySessions.findIndex((s) => s.id === id && s.organizationId === orgId);
    if (idx === -1) {
      throw new TenantIsolationError('Gateway session not found in active organization.');
    }
    const updated: GatewaySession = {
      ...db.gatewaySessions[idx],
      ...patch,
      id,
      organizationId: orgId,
    };
    db.gatewaySessions[idx] = updated;
    writeDatabase(db);
    return updated;
  }
}

export class LocalProcessedWebhookRepository implements IProcessedWebhookRepository {
  findByEventId(eventId: string): ProcessedWebhook | null {
    return (getDb().processedWebhooks ?? []).find((w) => w.eventId === eventId) ?? null;
  }

  create(record: ProcessedWebhook): ProcessedWebhook {
    const db = getDb();
    if (!db.processedWebhooks) db.processedWebhooks = [];
    db.processedWebhooks.push(record);
    writeDatabase(db);
    return record;
  }
}

// =====================================
// STEP 4 REPOSITORY IMPLEMENTATIONS
// =====================================

export class LocalMaintenanceTicketRepository implements IMaintenanceTicketRepository {
  findAll(organizationId?: string): MaintenanceTicket[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (getDb().maintenanceTickets ?? [])
      .filter((t) => t.organizationId === orgId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  findById(id: string, organizationId?: string): MaintenanceTicket | null {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (
      (getDb().maintenanceTickets ?? []).find(
        (t) => t.id === id && t.organizationId === orgId
      ) ?? null
    );
  }

  findByNumber(number: string, organizationId?: string): MaintenanceTicket | null {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (
      (getDb().maintenanceTickets ?? []).find(
        (t) => t.number === number && t.organizationId === orgId
      ) ?? null
    );
  }

  findByUnit(unitId: string, organizationId?: string): MaintenanceTicket[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (getDb().maintenanceTickets ?? [])
      .filter((t) => t.organizationId === orgId && t.unitId === unitId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  findByBuilding(buildingId: string, organizationId?: string): MaintenanceTicket[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (getDb().maintenanceTickets ?? [])
      .filter((t) => t.organizationId === orgId && t.buildingId === buildingId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  nextTicketNumber(year: number, organizationId?: string): string {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    if (!db.ticketSequences) db.ticketSequences = [];
    const idx = db.ticketSequences.findIndex(
      (s) => s.organizationId === orgId && s.year === year
    );
    let nextNum = 1;
    if (idx === -1) {
      db.ticketSequences.push({ organizationId: orgId, year, lastNumber: 1 });
    } else {
      nextNum = db.ticketSequences[idx].lastNumber + 1;
      db.ticketSequences[idx] = { organizationId: orgId, year, lastNumber: nextNum };
    }
    writeDatabase(db);
    return `MNT-${year}-${String(nextNum).padStart(6, '0')}`;
  }

  create(ticket: MaintenanceTicket, organizationId?: string): MaintenanceTicket {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    if (!db.maintenanceTickets) db.maintenanceTickets = [];
    const scoped: MaintenanceTicket = { ...ticket, organizationId: orgId };
    db.maintenanceTickets.push(scoped);
    writeDatabase(db);
    return scoped;
  }

  update(
    id: string,
    patch: Partial<MaintenanceTicket>,
    organizationId?: string
  ): MaintenanceTicket {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    if (!db.maintenanceTickets) db.maintenanceTickets = [];
    const idx = db.maintenanceTickets.findIndex(
      (t) => t.id === id && t.organizationId === orgId
    );
    if (idx === -1) {
      throw new TenantIsolationError('Maintenance ticket not found in active organization.');
    }
    const updated: MaintenanceTicket = {
      ...db.maintenanceTickets[idx],
      ...patch,
      id,
      organizationId: orgId,
    };
    db.maintenanceTickets[idx] = updated;
    writeDatabase(db);
    return updated;
  }
}

export class LocalTicketEventRepository implements ITicketEventRepository {
  findAllByTicket(ticketId: string, organizationId?: string): TicketEvent[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (getDb().ticketEvents ?? [])
      .filter((e) => e.organizationId === orgId && e.ticketId === ticketId)
      .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
  }

  create(event: TicketEvent, organizationId?: string): TicketEvent {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    if (!db.ticketEvents) db.ticketEvents = [];
    const scoped: TicketEvent = { ...event, organizationId: orgId };
    db.ticketEvents.push(scoped);
    writeDatabase(db);
    return scoped;
  }
}

export class LocalTicketCommentRepository implements ITicketCommentRepository {
  findAllByTicket(ticketId: string, organizationId?: string): TicketComment[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (getDb().ticketComments ?? [])
      .filter((c) => c.organizationId === orgId && c.ticketId === ticketId)
      .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
  }

  create(comment: TicketComment, organizationId?: string): TicketComment {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    if (!db.ticketComments) db.ticketComments = [];
    const scoped: TicketComment = { ...comment, organizationId: orgId };
    db.ticketComments.push(scoped);
    writeDatabase(db);
    return scoped;
  }
}

export class LocalApprovalRequestRepository implements IApprovalRequestRepository {
  findAll(organizationId?: string): ApprovalRequest[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (getDb().approvalRequests ?? [])
      .filter((a) => a.organizationId === orgId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  findById(id: string, organizationId?: string): ApprovalRequest | null {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (
      (getDb().approvalRequests ?? []).find(
        (a) => a.id === id && a.organizationId === orgId
      ) ?? null
    );
  }

  findByTicket(ticketId: string, organizationId?: string): ApprovalRequest[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (getDb().approvalRequests ?? [])
      .filter((a) => a.organizationId === orgId && a.ticketId === ticketId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  findByOwner(ownerId: string, organizationId?: string): ApprovalRequest[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (getDb().approvalRequests ?? [])
      .filter((a) => a.organizationId === orgId && a.ownerId === ownerId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  create(req: ApprovalRequest, organizationId?: string): ApprovalRequest {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    if (!db.approvalRequests) db.approvalRequests = [];
    const scoped: ApprovalRequest = { ...req, organizationId: orgId };
    db.approvalRequests.push(scoped);
    writeDatabase(db);
    return scoped;
  }

  update(
    id: string,
    patch: Partial<ApprovalRequest>,
    organizationId?: string
  ): ApprovalRequest {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    if (!db.approvalRequests) db.approvalRequests = [];
    const idx = db.approvalRequests.findIndex(
      (a) => a.id === id && a.organizationId === orgId
    );
    if (idx === -1) {
      throw new TenantIsolationError('Approval request not found in active organization.');
    }
    const updated: ApprovalRequest = {
      ...db.approvalRequests[idx],
      ...patch,
      id,
      organizationId: orgId,
    };
    db.approvalRequests[idx] = updated;
    writeDatabase(db);
    return updated;
  }
}

export class LocalVendorJobRepository implements IVendorJobRepository {
  findAll(organizationId?: string): VendorJob[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (getDb().vendorJobs ?? [])
      .filter((j) => j.organizationId === orgId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  findById(id: string, organizationId?: string): VendorJob | null {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (
      (getDb().vendorJobs ?? []).find((j) => j.id === id && j.organizationId === orgId) ?? null
    );
  }

  findByTicket(ticketId: string, organizationId?: string): VendorJob[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (getDb().vendorJobs ?? [])
      .filter((j) => j.organizationId === orgId && j.ticketId === ticketId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  findByVendor(vendorId: string, organizationId?: string): VendorJob[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (getDb().vendorJobs ?? [])
      .filter((j) => j.organizationId === orgId && j.vendorId === vendorId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  create(job: VendorJob, organizationId?: string): VendorJob {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    if (!db.vendorJobs) db.vendorJobs = [];
    const scoped: VendorJob = { ...job, organizationId: orgId };
    db.vendorJobs.push(scoped);
    writeDatabase(db);
    return scoped;
  }

  update(id: string, patch: Partial<VendorJob>, organizationId?: string): VendorJob {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    if (!db.vendorJobs) db.vendorJobs = [];
    const idx = db.vendorJobs.findIndex((j) => j.id === id && j.organizationId === orgId);
    if (idx === -1) {
      throw new TenantIsolationError('Vendor job not found in active organization.');
    }
    const updated: VendorJob = {
      ...db.vendorJobs[idx],
      ...patch,
      id,
      organizationId: orgId,
    };
    db.vendorJobs[idx] = updated;
    writeDatabase(db);
    return updated;
  }
}

export class LocalRecurringTaskRepository implements IRecurringTaskRepository {
  findAll(organizationId?: string): RecurringTask[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (getDb().recurringTasks ?? [])
      .filter((t) => t.organizationId === orgId)
      .sort((a, b) => a.nextDueDate.localeCompare(b.nextDueDate));
  }

  findById(id: string, organizationId?: string): RecurringTask | null {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (
      (getDb().recurringTasks ?? []).find(
        (t) => t.id === id && t.organizationId === orgId
      ) ?? null
    );
  }

  create(task: RecurringTask, organizationId?: string): RecurringTask {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    if (!db.recurringTasks) db.recurringTasks = [];
    const scoped: RecurringTask = { ...task, organizationId: orgId };
    db.recurringTasks.push(scoped);
    writeDatabase(db);
    return scoped;
  }

  update(id: string, patch: Partial<RecurringTask>, organizationId?: string): RecurringTask {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    if (!db.recurringTasks) db.recurringTasks = [];
    const idx = db.recurringTasks.findIndex(
      (t) => t.id === id && t.organizationId === orgId
    );
    if (idx === -1) {
      throw new TenantIsolationError('Recurring task not found in active organization.');
    }
    const updated: RecurringTask = {
      ...db.recurringTasks[idx],
      ...patch,
      id,
      organizationId: orgId,
    };
    db.recurringTasks[idx] = updated;
    writeDatabase(db);
    return updated;
  }

  delete(id: string, organizationId?: string): void {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    if (!db.recurringTasks) db.recurringTasks = [];
    const idx = db.recurringTasks.findIndex(
      (t) => t.id === id && t.organizationId === orgId
    );
    if (idx === -1) {
      throw new TenantIsolationError('Recurring task not found in active organization.');
    }
    db.recurringTasks.splice(idx, 1);
    writeDatabase(db);
  }
}

// =====================================
// STEP 5 REPOSITORY IMPLEMENTATIONS
// =====================================

export class LocalAccountingPeriodRepository implements IAccountingPeriodRepository {
  findAll(organizationId?: string): AccountingPeriod[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (getDb().accountingPeriods ?? [])
      .filter((p) => p.organizationId === orgId)
      .sort((a, b) => b.periodMonth.localeCompare(a.periodMonth));
  }

  findByMonth(periodMonth: string, organizationId?: string): AccountingPeriod | null {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (
      (getDb().accountingPeriods ?? []).find(
        (p) => p.organizationId === orgId && p.periodMonth === periodMonth
      ) ?? null
    );
  }

  findById(id: string, organizationId?: string): AccountingPeriod | null {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (
      (getDb().accountingPeriods ?? []).find(
        (p) => p.id === id && p.organizationId === orgId
      ) ?? null
    );
  }

  upsert(period: AccountingPeriod, organizationId?: string): AccountingPeriod {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    if (!db.accountingPeriods) db.accountingPeriods = [];
    const scoped: AccountingPeriod = { ...period, organizationId: orgId };
    const idx = db.accountingPeriods.findIndex(
      (p) => p.organizationId === orgId && p.periodMonth === period.periodMonth
    );
    if (idx === -1) {
      db.accountingPeriods.push(scoped);
    } else {
      db.accountingPeriods[idx] = scoped;
    }
    writeDatabase(db);
    return scoped;
  }
}

export class LocalOwnerStatementRepository implements IOwnerStatementRepository {
  findAll(organizationId?: string): OwnerStatement[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (getDb().ownerStatements ?? [])
      .filter((s) => s.organizationId === orgId)
      .sort((a, b) => {
        const monthDiff = b.periodMonth.localeCompare(a.periodMonth);
        if (monthDiff !== 0) return monthDiff;
        return b.version - a.version;
      });
  }

  findById(id: string, organizationId?: string): OwnerStatement | null {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (
      (getDb().ownerStatements ?? []).find(
        (s) => s.id === id && s.organizationId === orgId
      ) ?? null
    );
  }

  findByOwner(ownerId: string, organizationId?: string): OwnerStatement[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return this.findAll(orgId).filter((s) => s.ownerId === ownerId);
  }

  findByMonth(periodMonth: string, organizationId?: string): OwnerStatement[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return this.findAll(orgId).filter((s) => s.periodMonth === periodMonth);
  }

  create(statement: OwnerStatement, organizationId?: string): OwnerStatement {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    if (!db.ownerStatements) db.ownerStatements = [];
    const scoped: OwnerStatement = { ...statement, organizationId: orgId };
    db.ownerStatements.push(scoped);
    writeDatabase(db);
    return scoped;
  }

  update(
    id: string,
    patch: Partial<OwnerStatement>,
    organizationId?: string
  ): OwnerStatement {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    if (!db.ownerStatements) db.ownerStatements = [];
    const idx = db.ownerStatements.findIndex(
      (s) => s.id === id && s.organizationId === orgId
    );
    if (idx === -1) {
      throw new TenantIsolationError('Owner statement not found in active organization.');
    }
    const updated: OwnerStatement = {
      ...db.ownerStatements[idx],
      ...patch,
      id,
      organizationId: orgId,
    };
    db.ownerStatements[idx] = updated;
    writeDatabase(db);
    return updated;
  }
}

export class LocalOwnerAdjustmentRepository implements IOwnerAdjustmentRepository {
  findAll(organizationId?: string): OwnerAdjustment[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (getDb().ownerAdjustments ?? [])
      .filter((a) => a.organizationId === orgId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  findByOwner(ownerId: string, organizationId?: string): OwnerAdjustment[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return this.findAll(orgId).filter((a) => a.ownerId === ownerId);
  }

  findById(id: string, organizationId?: string): OwnerAdjustment | null {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (
      (getDb().ownerAdjustments ?? []).find(
        (a) => a.id === id && a.organizationId === orgId
      ) ?? null
    );
  }

  create(adjustment: OwnerAdjustment, organizationId?: string): OwnerAdjustment {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    if (!db.ownerAdjustments) db.ownerAdjustments = [];
    const scoped: OwnerAdjustment = { ...adjustment, organizationId: orgId };
    db.ownerAdjustments.push(scoped);
    writeDatabase(db);
    return scoped;
  }
}

export class LocalPayoutRepository implements IPayoutRepository {
  findAll(organizationId?: string): Payout[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (getDb().payouts ?? [])
      .filter((p) => p.organizationId === orgId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  findByOwner(ownerId: string, organizationId?: string): Payout[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return this.findAll(orgId).filter((p) => p.ownerId === ownerId);
  }

  findById(id: string, organizationId?: string): Payout | null {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (
      (getDb().payouts ?? []).find((p) => p.id === id && p.organizationId === orgId) ??
      null
    );
  }

  create(payout: Payout, organizationId?: string): Payout {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    if (!db.payouts) db.payouts = [];
    const scoped: Payout = { ...payout, organizationId: orgId };
    db.payouts.push(scoped);
    writeDatabase(db);
    return scoped;
  }

  update(id: string, patch: Partial<Payout>, organizationId?: string): Payout {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    if (!db.payouts) db.payouts = [];
    const idx = db.payouts.findIndex((p) => p.id === id && p.organizationId === orgId);
    if (idx === -1) {
      throw new TenantIsolationError('Payout not found in active organization.');
    }
    const updated: Payout = {
      ...db.payouts[idx],
      ...patch,
      id,
      organizationId: orgId,
    };
    db.payouts[idx] = updated;
    writeDatabase(db);
    return updated;
  }
}

export class LocalDepositSettlementRepository implements IDepositSettlementRepository {
  findAll(organizationId?: string): DepositSettlement[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (getDb().depositSettlements ?? [])
      .filter((s) => s.organizationId === orgId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  findById(id: string, organizationId?: string): DepositSettlement | null {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (
      (getDb().depositSettlements ?? []).find(
        (s) => s.id === id && s.organizationId === orgId
      ) ?? null
    );
  }

  findByLease(leaseId: string, organizationId?: string): DepositSettlement[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return this.findAll(orgId).filter((s) => s.leaseId === leaseId);
  }

  create(settlement: DepositSettlement, organizationId?: string): DepositSettlement {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    if (!db.depositSettlements) db.depositSettlements = [];
    const scoped: DepositSettlement = { ...settlement, organizationId: orgId };
    db.depositSettlements.push(scoped);
    writeDatabase(db);
    return scoped;
  }

  update(
    id: string,
    patch: Partial<DepositSettlement>,
    organizationId?: string
  ): DepositSettlement {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    if (!db.depositSettlements) db.depositSettlements = [];
    const idx = db.depositSettlements.findIndex(
      (s) => s.id === id && s.organizationId === orgId
    );
    if (idx === -1) {
      throw new TenantIsolationError('Deposit settlement not found in active organization.');
    }
    const updated: DepositSettlement = {
      ...db.depositSettlements[idx],
      ...patch,
      id,
      organizationId: orgId,
    };
    db.depositSettlements[idx] = updated;
    writeDatabase(db);
    return updated;
  }
}

export class LocalIntegrityCheckRepository implements IIntegrityCheckRepository {
  findAll(organizationId?: string): IntegrityCheckRun[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (getDb().integrityCheckRuns ?? [])
      .filter((r) => r.organizationId === orgId)
      .sort((a, b) => new Date(b.runAt).getTime() - new Date(a.runAt).getTime());
  }

  findLatest(organizationId?: string): IntegrityCheckRun | null {
    return this.findAll(organizationId)[0] ?? null;
  }

  create(run: IntegrityCheckRun, organizationId?: string): IntegrityCheckRun {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    if (!db.integrityCheckRuns) db.integrityCheckRuns = [];
    const scoped: IntegrityCheckRun = { ...run, organizationId: orgId };
    db.integrityCheckRuns.push(scoped);
    writeDatabase(db);
    return scoped;
  }
}

// =====================================
// STEP 6 REPOSITORY IMPLEMENTATIONS
// =====================================

export class LocalAiSettingsRepository implements IAiSettingsRepository {
  findByOrg(organizationId?: string): AiSettings | null {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (getDb().aiSettings ?? []).find((s) => s.organizationId === orgId) ?? null;
  }

  upsert(settings: AiSettings, organizationId?: string): AiSettings {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    if (!db.aiSettings) db.aiSettings = [];
    const scoped: AiSettings = { ...settings, organizationId: orgId };
    const idx = db.aiSettings.findIndex((s) => s.organizationId === orgId);
    if (idx === -1) {
      db.aiSettings.push(scoped);
    } else {
      db.aiSettings[idx] = scoped;
    }
    writeDatabase(db);
    return scoped;
  }
}

export class LocalAiCallLogRepository implements IAiCallLogRepository {
  findAll(organizationId?: string): AiCallLog[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (getDb().aiCallLogs ?? [])
      .filter((l) => l.organizationId === orgId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  create(log: AiCallLog, organizationId?: string): AiCallLog {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    if (!db.aiCallLogs) db.aiCallLogs = [];
    const scoped: AiCallLog = { ...log, organizationId: orgId };
    db.aiCallLogs.push(scoped);
    writeDatabase(db);
    return scoped;
  }
}

export class LocalAiFeedbackRepository implements IAiFeedbackRepository {
  findAll(organizationId?: string): AiFeedback[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (getDb().aiFeedbacks ?? [])
      .filter((f) => f.organizationId === orgId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  create(feedback: AiFeedback, organizationId?: string): AiFeedback {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    if (!db.aiFeedbacks) db.aiFeedbacks = [];
    const scoped: AiFeedback = { ...feedback, organizationId: orgId };
    db.aiFeedbacks.push(scoped);
    writeDatabase(db);
    return scoped;
  }
}

export class LocalExtractionJobRepository implements IExtractionJobRepository {
  findAll(organizationId?: string): ExtractionJob[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (getDb().extractionJobs ?? [])
      .filter((j) => j.organizationId === orgId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  findById(id: string, organizationId?: string): ExtractionJob | null {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (
      (getDb().extractionJobs ?? []).find((j) => j.id === id && j.organizationId === orgId) ??
      null
    );
  }

  create(job: ExtractionJob, organizationId?: string): ExtractionJob {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    if (!db.extractionJobs) db.extractionJobs = [];
    const scoped: ExtractionJob = { ...job, organizationId: orgId };
    db.extractionJobs.push(scoped);
    writeDatabase(db);
    return scoped;
  }

  update(id: string, patch: Partial<ExtractionJob>, organizationId?: string): ExtractionJob {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    if (!db.extractionJobs) db.extractionJobs = [];
    const idx = db.extractionJobs.findIndex((j) => j.id === id && j.organizationId === orgId);
    if (idx === -1) {
      throw new TenantIsolationError('Extraction job not found in active organization.');
    }
    const updated: ExtractionJob = {
      ...db.extractionJobs[idx],
      ...patch,
      id,
      organizationId: orgId,
    };
    db.extractionJobs[idx] = updated;
    writeDatabase(db);
    return updated;
  }

  delete(id: string, organizationId?: string): void {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    if (!db.extractionJobs) db.extractionJobs = [];
    const idx = db.extractionJobs.findIndex((j) => j.id === id && j.organizationId === orgId);
    if (idx === -1) {
      throw new TenantIsolationError('Extraction job not found in active organization.');
    }
    db.extractionJobs.splice(idx, 1);
    writeDatabase(db);
  }
}

export class LocalMessageDraftRepository implements IMessageDraftRepository {
  findAll(organizationId?: string): MessageDraft[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (getDb().messageDrafts ?? [])
      .filter((d) => d.organizationId === orgId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  findById(id: string, organizationId?: string): MessageDraft | null {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (
      (getDb().messageDrafts ?? []).find((d) => d.id === id && d.organizationId === orgId) ??
      null
    );
  }

  findByIdempotencyKey(key: string, organizationId?: string): MessageDraft | null {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (
      (getDb().messageDrafts ?? []).find(
        (d) => d.organizationId === orgId && d.idempotencyKey === key
      ) ?? null
    );
  }

  create(draft: MessageDraft, organizationId?: string): MessageDraft {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    if (!db.messageDrafts) db.messageDrafts = [];
    const scoped: MessageDraft = { ...draft, organizationId: orgId };
    db.messageDrafts.push(scoped);
    writeDatabase(db);
    return scoped;
  }

  update(id: string, patch: Partial<MessageDraft>, organizationId?: string): MessageDraft {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    if (!db.messageDrafts) db.messageDrafts = [];
    const idx = db.messageDrafts.findIndex((d) => d.id === id && d.organizationId === orgId);
    if (idx === -1) {
      throw new TenantIsolationError('Message draft not found in active organization.');
    }
    const updated: MessageDraft = {
      ...db.messageDrafts[idx],
      ...patch,
      id,
      organizationId: orgId,
    };
    db.messageDrafts[idx] = updated;
    writeDatabase(db);
    return updated;
  }
}

export class LocalMessageLogRepository implements IMessageLogRepository {
  findAll(organizationId?: string): MessageLog[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (getDb().messageLogs ?? [])
      .filter((m) => m.organizationId === orgId)
      .sort((a, b) => new Date(b.queuedAt).getTime() - new Date(a.queuedAt).getTime());
  }

  findByIdempotencyKey(key: string, organizationId?: string): MessageLog | null {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (
      (getDb().messageLogs ?? []).find(
        (m) => m.organizationId === orgId && m.idempotencyKey === key
      ) ?? null
    );
  }

  create(entry: MessageLog, organizationId?: string): MessageLog {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    if (!db.messageLogs) db.messageLogs = [];
    const scoped: MessageLog = { ...entry, organizationId: orgId };
    db.messageLogs.push(scoped);
    writeDatabase(db);
    return scoped;
  }
}

export class LocalAssistantConversationRepository implements IAssistantConversationRepository {
  findAllForUser(userId: string, organizationId?: string): AssistantConversation[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (getDb().assistantConversations ?? [])
      .filter((c) => c.organizationId === orgId && c.userId === userId)
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  }

  findAll(organizationId?: string): AssistantConversation[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (getDb().assistantConversations ?? [])
      .filter((c) => c.organizationId === orgId)
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  }

  findById(id: string, organizationId?: string): AssistantConversation | null {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (
      (getDb().assistantConversations ?? []).find(
        (c) => c.id === id && c.organizationId === orgId
      ) ?? null
    );
  }

  upsert(conv: AssistantConversation, organizationId?: string): AssistantConversation {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    if (!db.assistantConversations) db.assistantConversations = [];
    const scoped: AssistantConversation = { ...conv, organizationId: orgId };
    const idx = db.assistantConversations.findIndex(
      (c) => c.id === conv.id && c.organizationId === orgId
    );
    if (idx === -1) {
      db.assistantConversations.push(scoped);
    } else {
      db.assistantConversations[idx] = scoped;
    }
    writeDatabase(db);
    return scoped;
  }

  deleteConversation(id: string, organizationId?: string): void {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    if (!db.assistantConversations) db.assistantConversations = [];
    if (!db.assistantMessages) db.assistantMessages = [];
    db.assistantConversations = db.assistantConversations.filter(
      (c) => !(c.id === id && c.organizationId === orgId)
    );
    db.assistantMessages = db.assistantMessages.filter(
      (m) => !(m.conversationId === id && m.organizationId === orgId)
    );
    writeDatabase(db);
  }

  findMessages(conversationId: string, organizationId?: string): AssistantMessage[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (getDb().assistantMessages ?? [])
      .filter((m) => m.organizationId === orgId && m.conversationId === conversationId)
      .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
  }

  appendMessage(msg: AssistantMessage, organizationId?: string): AssistantMessage {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    if (!db.assistantMessages) db.assistantMessages = [];
    const scoped: AssistantMessage = { ...msg, organizationId: orgId };
    db.assistantMessages.push(scoped);
    writeDatabase(db);
    return scoped;
  }
}

export class LocalInsightRepository implements IInsightRepository {
  findAll(organizationId?: string): Insight[] {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (getDb().insights ?? [])
      .filter((i) => i.organizationId === orgId)
      .sort((a, b) => new Date(b.detectedAt).getTime() - new Date(a.detectedAt).getTime());
  }

  findById(id: string, organizationId?: string): Insight | null {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (
      (getDb().insights ?? []).find((i) => i.id === id && i.organizationId === orgId) ?? null
    );
  }

  findByDedupeKey(dedupeKey: string, organizationId?: string): Insight | null {
    const orgId = resolveScopedOrganizationId(organizationId);
    return (
      (getDb().insights ?? []).find(
        (i) => i.organizationId === orgId && i.dedupeKey === dedupeKey
      ) ?? null
    );
  }

  create(insight: Insight, organizationId?: string): Insight {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    if (!db.insights) db.insights = [];
    const scoped: Insight = { ...insight, organizationId: orgId };
    db.insights.push(scoped);
    writeDatabase(db);
    return scoped;
  }

  update(id: string, patch: Partial<Insight>, organizationId?: string): Insight {
    const orgId = resolveScopedOrganizationId(organizationId);
    const db = getDb();
    if (!db.insights) db.insights = [];
    const idx = db.insights.findIndex((i) => i.id === id && i.organizationId === orgId);
    if (idx === -1) {
      throw new TenantIsolationError('Insight not found in active organization.');
    }
    const updated: Insight = { ...db.insights[idx], ...patch, id, organizationId: orgId };
    db.insights[idx] = updated;
    writeDatabase(db);
    return updated;
  }
}


