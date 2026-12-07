/**
 * Repository interface contracts for RentFlow.
 * Services depend strictly on these interfaces so LocalStorage repositories
 * can be replaced by Supabase/Postgres adapters without changing UI or business logic.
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

export interface IOrganizationRepository {
  findAll(): Organization[];
  findById(id: string): Organization | null;
  create(org: Organization): Organization;
  update(id: string, patch: Partial<Organization>): Organization;
}

export interface IUserRepository {
  findAll(organizationId?: string): User[];
  findById(id: string, organizationId?: string): User | null;
  findByEmailForAuth(email: string): User | null;
  findByIdForAuth(id: string): User | null;
  create(user: User, organizationId?: string): User;
  update(id: string, patch: Partial<User>, organizationId?: string): User;
  updatePasswordForAuth(id: string, passwordHash: string): User;
}

export interface IBuildingRepository {
  findAll(organizationId?: string): Building[];
  findById(id: string, organizationId?: string): Building | null;
  create(building: Building, organizationId?: string): Building;
  update(id: string, patch: Partial<Building>, organizationId?: string): Building;
}

export interface IFloorRepository {
  findAllByBuilding(buildingId: string, organizationId?: string): Floor[];
  findAll(organizationId?: string): Floor[];
  findById(id: string, organizationId?: string): Floor | null;
  create(floor: Floor, organizationId?: string): Floor;
  update(id: string, patch: Partial<Floor>, organizationId?: string): Floor;
  updateMany(floors: Floor[], organizationId?: string): Floor[];
  delete(id: string, organizationId?: string): void;
}

export interface IUnitRepository {
  findAll(organizationId?: string): Unit[];
  findAllByBuilding(buildingId: string, organizationId?: string): Unit[];
  findAllByFloor(floorId: string, organizationId?: string): Unit[];
  findById(id: string, organizationId?: string): Unit | null;
  countActive(organizationId?: string): number;
  create(unit: Unit, organizationId?: string): Unit;
  createMany(units: Unit[], organizationId?: string): Unit[];
  update(id: string, patch: Partial<Unit>, organizationId?: string): Unit;
}

export interface ICustomFieldRepository {
  findAll(entity?: CustomFieldEntity, organizationId?: string): CustomFieldDefinition[];
  findById(id: string, organizationId?: string): CustomFieldDefinition | null;
  create(field: CustomFieldDefinition, organizationId?: string): CustomFieldDefinition;
  update(id: string, patch: Partial<CustomFieldDefinition>, organizationId?: string): CustomFieldDefinition;
  delete(id: string, organizationId?: string): void;
}

export interface IInviteRepository {
  findAll(organizationId?: string): Invite[];
  findByToken(token: string): Invite | null;
  create(invite: Invite, organizationId?: string): Invite;
  markAccepted(id: string, acceptedAt: string): Invite;
}

export interface IPasswordResetRepository {
  findByToken(token: string): PasswordResetToken | null;
  create(reset: PasswordResetToken): PasswordResetToken;
  markUsed(id: string, usedAt: string): PasswordResetToken;
}

export interface IAuditLogRepository {
  findAll(organizationId?: string): AuditLog[];
  create(entry: AuditLog, organizationId?: string): AuditLog;
}

export interface IDomainEventRepository {
  findAll(organizationId?: string): DomainEvent[];
  create(event: DomainEvent, organizationId?: string): DomainEvent;
}

// Step 2 Repositories

export interface ITenantRepository {
  findAll(organizationId?: string): TenantProfile[];
  findById(id: string, organizationId?: string): TenantProfile | null;
  findByUserId(userId: string, organizationId?: string): TenantProfile | null;
  findByEmail(email: string, organizationId?: string): TenantProfile | null;
  create(profile: TenantProfile, organizationId?: string): TenantProfile;
  update(id: string, patch: Partial<TenantProfile>, organizationId?: string): TenantProfile;
}

export interface IOwnerRepository {
  findAll(organizationId?: string): OwnerProfile[];
  findById(id: string, organizationId?: string): OwnerProfile | null;
  findByUserId(userId: string, organizationId?: string): OwnerProfile | null;
  findByEmail(email: string, organizationId?: string): OwnerProfile | null;
  create(profile: OwnerProfile, organizationId?: string): OwnerProfile;
  update(id: string, patch: Partial<OwnerProfile>, organizationId?: string): OwnerProfile;
}

export interface IVendorRepository {
  findAll(organizationId?: string): VendorProfile[];
  findById(id: string, organizationId?: string): VendorProfile | null;
  findByUserId(userId: string, organizationId?: string): VendorProfile | null;
  findByEmail(email: string, organizationId?: string): VendorProfile | null;
  create(profile: VendorProfile, organizationId?: string): VendorProfile;
  update(id: string, patch: Partial<VendorProfile>, organizationId?: string): VendorProfile;
}

export interface IOwnershipRepository {
  findAll(organizationId?: string): Ownership[];
  findAllByUnit(unitId: string, includeHistorical?: boolean, organizationId?: string): Ownership[];
  findAllByOwner(ownerId: string, includeHistorical?: boolean, organizationId?: string): Ownership[];
  create(ownership: Ownership, organizationId?: string): Ownership;
  update(id: string, patch: Partial<Ownership>, organizationId?: string): Ownership;
}

export interface ILeaseRepository {
  findAll(organizationId?: string): Lease[];
  findAllByUnit(unitId: string, organizationId?: string): Lease[];
  findAllByTenant(tenantId: string, organizationId?: string): Lease[];
  findById(id: string, organizationId?: string): Lease | null;
  create(lease: Lease, organizationId?: string): Lease;
  update(id: string, patch: Partial<Lease>, organizationId?: string): Lease;
}

export interface IInvoiceRepository {
  findAll(organizationId?: string): Invoice[];
  findAllByLease(leaseId: string, organizationId?: string): Invoice[];
  findAllByTenant(tenantId: string, organizationId?: string): Invoice[];
  findById(id: string, organizationId?: string): Invoice | null;
  findByIdempotencyKey(key: string, organizationId?: string): Invoice | null;
  nextInvoiceNumber(year: number, organizationId?: string): string;
  create(invoice: Invoice, organizationId?: string): Invoice;
  createMany(invoices: Invoice[], organizationId?: string): Invoice[];
  update(id: string, patch: Partial<Invoice>, organizationId?: string): Invoice;
}

export interface IDocumentRepository {
  findAll(organizationId?: string): Document[];
  findByEntity(
    entityType: DocumentEntityType,
    entityId: string,
    organizationId?: string
  ): Document[];
  findById(id: string, organizationId?: string): Document | null;
  create(doc: Document, organizationId?: string): Document;
  delete(id: string, organizationId?: string): void;
}

export interface INotificationPreferenceRepository {
  findByProfile(
    profileType: NotificationProfileType,
    profileId: string,
    organizationId?: string
  ): NotificationPreference | null;
  upsert(pref: NotificationPreference, organizationId?: string): NotificationPreference;
}

export interface INotificationRepository {
  findAllForUser(userId: string, organizationId?: string): Notification[];
  findByDedupeKey(userId: string, dedupeKey: string, organizationId?: string): Notification | null;
  create(notification: Notification, organizationId?: string): Notification;
  markRead(id: string, userId: string, organizationId?: string): Notification;
  markAllRead(userId: string, organizationId?: string): void;
}

export interface ISchedulerRepository {
  findAll(organizationId?: string): SchedulerJobRun[];
  findByJobName(jobName: SchedulerJobName, organizationId?: string): SchedulerJobRun | null;
  upsert(run: SchedulerJobRun, organizationId?: string): SchedulerJobRun;
}

// Step 3 Repositories

export interface IPaymentRepository {
  findAll(organizationId?: string): Payment[];
  findAllByInvoice(invoiceId: string, organizationId?: string): Payment[];
  findAllByTenant(tenantId: string, organizationId?: string): Payment[];
  findById(id: string, organizationId?: string): Payment | null;
  findByGatewayRef(gatewayRef: string, organizationId?: string): Payment | null;
  findByGatewayRefGlobal(gatewayRef: string): Payment | null;
  findByIdempotencyKey(key: string, organizationId?: string): Payment | null;
  create(payment: Payment, organizationId?: string): Payment;
  update(id: string, patch: Partial<Payment>, organizationId?: string): Payment;
}

export interface IChequeRepository {
  findAll(organizationId?: string): Cheque[];
  findById(id: string, organizationId?: string): Cheque | null;
  findByPaymentId(paymentId: string, organizationId?: string): Cheque | null;
  create(cheque: Cheque, organizationId?: string): Cheque;
  update(id: string, patch: Partial<Cheque>, organizationId?: string): Cheque;
}

export interface IReceiptRepository {
  findAll(organizationId?: string): Receipt[];
  findAllByInvoice(invoiceId: string, organizationId?: string): Receipt[];
  findByPaymentId(paymentId: string, organizationId?: string): Receipt | null;
  findById(id: string, organizationId?: string): Receipt | null;
  nextReceiptNumber(year: number, organizationId?: string): string;
  create(receipt: Receipt, organizationId?: string): Receipt;
}

export interface ILedgerRepository {
  findAll(organizationId?: string): LedgerEntry[];
  findByTransactionId(transactionId: string, organizationId?: string): LedgerEntry[];
  findByRef(refType: LedgerEntry['refType'], refId: string, organizationId?: string): LedgerEntry[];
  appendMany(entries: LedgerEntry[], organizationId?: string): LedgerEntry[];
}

export interface IGatewaySessionRepository {
  findAll(organizationId?: string): GatewaySession[];
  findById(id: string, organizationId?: string): GatewaySession | null;
  findByIdGlobal(id: string): GatewaySession | null;
  findByInvoiceId(invoiceId: string, organizationId?: string): GatewaySession[];
  findActiveByInvoice(invoiceId: string, organizationId?: string): GatewaySession[];
  create(session: GatewaySession, organizationId?: string): GatewaySession;
  update(id: string, patch: Partial<GatewaySession>, organizationId?: string): GatewaySession;
}

export interface IProcessedWebhookRepository {
  findByEventId(eventId: string): ProcessedWebhook | null;
  create(record: ProcessedWebhook): ProcessedWebhook;
}

// Step 4 Repositories

export interface IMaintenanceTicketRepository {
  findAll(organizationId?: string): MaintenanceTicket[];
  findById(id: string, organizationId?: string): MaintenanceTicket | null;
  findByNumber(number: string, organizationId?: string): MaintenanceTicket | null;
  findByUnit(unitId: string, organizationId?: string): MaintenanceTicket[];
  findByBuilding(buildingId: string, organizationId?: string): MaintenanceTicket[];
  nextTicketNumber(year: number, organizationId?: string): string;
  create(ticket: MaintenanceTicket, organizationId?: string): MaintenanceTicket;
  update(id: string, patch: Partial<MaintenanceTicket>, organizationId?: string): MaintenanceTicket;
}

export interface ITicketEventRepository {
  findAllByTicket(ticketId: string, organizationId?: string): TicketEvent[];
  create(event: TicketEvent, organizationId?: string): TicketEvent;
}

export interface ITicketCommentRepository {
  findAllByTicket(ticketId: string, organizationId?: string): TicketComment[];
  create(comment: TicketComment, organizationId?: string): TicketComment;
}

export interface IApprovalRequestRepository {
  findAll(organizationId?: string): ApprovalRequest[];
  findById(id: string, organizationId?: string): ApprovalRequest | null;
  findByTicket(ticketId: string, organizationId?: string): ApprovalRequest[];
  findByOwner(ownerId: string, organizationId?: string): ApprovalRequest[];
  create(req: ApprovalRequest, organizationId?: string): ApprovalRequest;
  update(id: string, patch: Partial<ApprovalRequest>, organizationId?: string): ApprovalRequest;
}

export interface IVendorJobRepository {
  findAll(organizationId?: string): VendorJob[];
  findById(id: string, organizationId?: string): VendorJob | null;
  findByTicket(ticketId: string, organizationId?: string): VendorJob[];
  findByVendor(vendorId: string, organizationId?: string): VendorJob[];
  create(job: VendorJob, organizationId?: string): VendorJob;
  update(id: string, patch: Partial<VendorJob>, organizationId?: string): VendorJob;
}

export interface IRecurringTaskRepository {
  findAll(organizationId?: string): RecurringTask[];
  findById(id: string, organizationId?: string): RecurringTask | null;
  create(task: RecurringTask, organizationId?: string): RecurringTask;
  update(id: string, patch: Partial<RecurringTask>, organizationId?: string): RecurringTask;
  delete(id: string, organizationId?: string): void;
}

// Step 5 Repositories

export interface IAccountingPeriodRepository {
  findAll(organizationId?: string): AccountingPeriod[];
  findByMonth(periodMonth: string, organizationId?: string): AccountingPeriod | null;
  findById(id: string, organizationId?: string): AccountingPeriod | null;
  upsert(period: AccountingPeriod, organizationId?: string): AccountingPeriod;
}

export interface IOwnerStatementRepository {
  findAll(organizationId?: string): OwnerStatement[];
  findById(id: string, organizationId?: string): OwnerStatement | null;
  findByOwner(ownerId: string, organizationId?: string): OwnerStatement[];
  findByMonth(periodMonth: string, organizationId?: string): OwnerStatement[];
  create(statement: OwnerStatement, organizationId?: string): OwnerStatement;
  update(id: string, patch: Partial<OwnerStatement>, organizationId?: string): OwnerStatement;
}

export interface IOwnerAdjustmentRepository {
  findAll(organizationId?: string): OwnerAdjustment[];
  findByOwner(ownerId: string, organizationId?: string): OwnerAdjustment[];
  findById(id: string, organizationId?: string): OwnerAdjustment | null;
  create(adjustment: OwnerAdjustment, organizationId?: string): OwnerAdjustment;
}

export interface IPayoutRepository {
  findAll(organizationId?: string): Payout[];
  findByOwner(ownerId: string, organizationId?: string): Payout[];
  findById(id: string, organizationId?: string): Payout | null;
  create(payout: Payout, organizationId?: string): Payout;
  update(id: string, patch: Partial<Payout>, organizationId?: string): Payout;
}

export interface IDepositSettlementRepository {
  findAll(organizationId?: string): DepositSettlement[];
  findById(id: string, organizationId?: string): DepositSettlement | null;
  findByLease(leaseId: string, organizationId?: string): DepositSettlement[];
  create(settlement: DepositSettlement, organizationId?: string): DepositSettlement;
  update(id: string, patch: Partial<DepositSettlement>, organizationId?: string): DepositSettlement;
}

export interface IIntegrityCheckRepository {
  findAll(organizationId?: string): IntegrityCheckRun[];
  findLatest(organizationId?: string): IntegrityCheckRun | null;
  create(run: IntegrityCheckRun, organizationId?: string): IntegrityCheckRun;
}

// Step 6 Repositories

export interface IAiSettingsRepository {
  findByOrg(organizationId?: string): AiSettings | null;
  upsert(settings: AiSettings, organizationId?: string): AiSettings;
}

export interface IAiCallLogRepository {
  findAll(organizationId?: string): AiCallLog[];
  create(log: AiCallLog, organizationId?: string): AiCallLog;
}

export interface IAiFeedbackRepository {
  findAll(organizationId?: string): AiFeedback[];
  create(feedback: AiFeedback, organizationId?: string): AiFeedback;
}

export interface IExtractionJobRepository {
  findAll(organizationId?: string): ExtractionJob[];
  findById(id: string, organizationId?: string): ExtractionJob | null;
  create(job: ExtractionJob, organizationId?: string): ExtractionJob;
  update(id: string, patch: Partial<ExtractionJob>, organizationId?: string): ExtractionJob;
  delete(id: string, organizationId?: string): void;
}

export interface IMessageDraftRepository {
  findAll(organizationId?: string): MessageDraft[];
  findById(id: string, organizationId?: string): MessageDraft | null;
  findByIdempotencyKey(key: string, organizationId?: string): MessageDraft | null;
  create(draft: MessageDraft, organizationId?: string): MessageDraft;
  update(id: string, patch: Partial<MessageDraft>, organizationId?: string): MessageDraft;
}

export interface IMessageLogRepository {
  findAll(organizationId?: string): MessageLog[];
  findByIdempotencyKey(key: string, organizationId?: string): MessageLog | null;
  create(entry: MessageLog, organizationId?: string): MessageLog;
}

export interface IAssistantConversationRepository {
  findAllForUser(userId: string, organizationId?: string): AssistantConversation[];
  findAll(organizationId?: string): AssistantConversation[];
  findById(id: string, organizationId?: string): AssistantConversation | null;
  upsert(conv: AssistantConversation, organizationId?: string): AssistantConversation;
  deleteConversation(id: string, organizationId?: string): void;
  findMessages(conversationId: string, organizationId?: string): AssistantMessage[];
  appendMessage(msg: AssistantMessage, organizationId?: string): AssistantMessage;
}

export interface IInsightRepository {
  findAll(organizationId?: string): Insight[];
  findById(id: string, organizationId?: string): Insight | null;
  findByDedupeKey(dedupeKey: string, organizationId?: string): Insight | null;
  create(insight: Insight, organizationId?: string): Insight;
  update(id: string, patch: Partial<Insight>, organizationId?: string): Insight;
}

