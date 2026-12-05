export type PlanType = 'STARTER' | 'PRO' | 'ENTERPRISE';
export type OrganizationStatus = 'ACTIVE' | 'SUSPENDED';
export type CurrencyCode = 'AED' | 'USD' | 'EUR' | 'GBP' | 'SAR' | 'PKR' | 'INR';

export type Role =
  | 'SUPER_ADMIN'
  | 'AGENCY_ADMIN'
  | 'BUILDING_MANAGER'
  | 'OWNER'
  | 'TENANT'
  | 'VENDOR';

export type UserStatus = 'ACTIVE' | 'INVITED' | 'DISABLED';
export type BuildingStatus = 'ACTIVE' | 'ARCHIVED';
export type UnitType = 'STUDIO' | 'APARTMENT' | 'PENTHOUSE' | 'SHOP' | 'OFFICE';
export type UnitStatus = 'VACANT' | 'OCCUPIED' | 'MAINTENANCE' | 'RESERVED';
export type CustomFieldEntity = 'BUILDING' | 'UNIT';
export type CustomFieldType = 'text' | 'number' | 'date' | 'select' | 'boolean';

export type CustomFieldValue = string | number | boolean | null;
export type CustomFieldValues = Record<string, CustomFieldValue>;

export interface LateFeePolicy {
  type: 'NONE' | 'FLAT' | 'PERCENT';
  amountMinor: number;
  percent: number;
  graceDays: number;
  capMinor: number;
  appliesTo: 'RENT';
}

export interface BillingSettings {
  lateFeePolicy: LateFeePolicy;
  commissionPercent: number;
  allowPartialPayments: boolean;
  minPartialPaymentMinor: number;
  enabledPaymentMethods: PaymentMethod[];
  chequeBounceFeeMinor: number;
  lateFeeIncomeSharedWithOwner: boolean;
  refundWaiveAdminThresholdMinor: number;
}

export interface MaintenanceSlaRule {
  responseHours: number;
  resolutionHours: number;
}

export type MaintenanceSlaConfig = Record<TicketUrgency, MaintenanceSlaRule>;

export interface MaintenanceSettings {
  maintenanceSla: MaintenanceSlaConfig;
  approvalReminderHours: number;
  approvalEscalationHours: number;
  approvalExpiryHours: number;
  reapprovalOverrunPercent: number;
  vendorOfferExpiryHours: number;
  vendorOfferReminderHours: number;
  autoCloseCompletedHours: number;
  emergencyKeywords: string[];
  emergencyPhone: string;
}

export interface Organization {
  id: string;
  name: string;
  logo: string;
  brandColor: string;
  currency: CurrencyCode;
  locale: string;
  plan: PlanType;
  unitLimit: number;
  status: OrganizationStatus;
  createdAt: string;
  // Step 3 billing policies (optional on raw input, always normalized via getOrgBillingSettings)
  lateFeePolicy?: LateFeePolicy;
  commissionPercent?: number;
  allowPartialPayments?: boolean;
  minPartialPaymentMinor?: number;
  enabledPaymentMethods?: PaymentMethod[];
  chequeBounceFeeMinor?: number;
  lateFeeIncomeSharedWithOwner?: boolean;
  refundWaiveAdminThresholdMinor?: number;
  // Step 4 maintenance policies (optional on raw input, always normalized via getOrgMaintenanceSettings)
  maintenanceSla?: MaintenanceSlaConfig;
  approvalReminderHours?: number;
  approvalEscalationHours?: number;
  approvalExpiryHours?: number;
  reapprovalOverrunPercent?: number;
  vendorOfferExpiryHours?: number;
  vendorOfferReminderHours?: number;
  autoCloseCompletedHours?: number;
  emergencyKeywords?: string[];
  emergencyPhone?: string;
}

export interface User {
  id: string;
  organizationId: string;
  name: string;
  email: string;
  phone: string;
  role: Role;
  passwordHash: string;
  status: UserStatus;
  assignedBuildingIds: string[];
  language: string;
  createdAt: string;
}

export interface Building {
  id: string;
  organizationId: string;
  name: string;
  address: string;
  city: string;
  managerIds: string[];
  amenities: string[];
  photos: string[];
  customFields: CustomFieldValues;
  status: BuildingStatus;
  createdAt: string;
}

export interface Floor {
  id: string;
  organizationId: string;
  buildingId: string;
  number: number;
  label: string;
}

export interface Unit {
  id: string;
  organizationId: string;
  buildingId: string;
  floorId: string;
  unitNumber: string;
  type: UnitType;
  bedrooms: number;
  bathrooms: number;
  areaSqft: number;
  furnished: boolean;
  baseRentMinor: number;
  status: UnitStatus;
  customFields: CustomFieldValues;
  photos: string[];
  archived: boolean;
  createdAt: string;
}

export interface CustomFieldDefinition {
  id: string;
  organizationId: string;
  entity: CustomFieldEntity;
  key: string;
  label: string;
  type: CustomFieldType;
  options: string[];
  required: boolean;
}

export interface Invite {
  id: string;
  organizationId: string;
  email: string;
  role: Role;
  token: string;
  assignedBuildingIds: string[];
  profileType?: 'TENANT' | 'OWNER' | 'VENDOR';
  profileId?: string;
  expiresAt: string;
  acceptedAt: string | null;
}

export interface PasswordResetToken {
  id: string;
  organizationId: string;
  userId: string;
  email: string;
  token: string;
  expiresAt: string;
  usedAt: string | null;
}

// =====================================
// STEP 2 ENTITIES
// =====================================

export type TenantStatus = 'ACTIVE' | 'FORMER';
export type OwnerStatus = 'ACTIVE' | 'INACTIVE';
export type VendorStatus = 'ACTIVE' | 'INACTIVE';
export type VendorTrade =
  | 'PLUMBING'
  | 'ELECTRICAL'
  | 'HVAC'
  | 'APPLIANCE'
  | 'STRUCTURAL'
  | 'PEST'
  | 'CLEANING'
  | 'OTHER';

export interface TenantProfile {
  id: string;
  organizationId: string;
  userId?: string;
  fullName: string;
  email: string;
  phone: string;
  nationalId: string;
  nationality: string;
  emergencyContactName: string;
  emergencyContactPhone: string;
  notes: string;
  status: TenantStatus;
  createdAt: string;
}

export interface OwnerProfile {
  id: string;
  organizationId: string;
  userId?: string;
  fullName: string;
  email: string;
  phone: string;
  nationalId: string;
  bankName: string;
  ibanOrAccount: string;
  maintenanceApprovalLimitMinor: number;
  notes: string;
  status: OwnerStatus;
  createdAt: string;
}

export interface VendorProfile {
  id: string;
  organizationId: string;
  userId?: string;
  companyName: string;
  contactName: string;
  email: string;
  phone: string;
  trades: VendorTrade[];
  hourlyRateMinor: number;
  rating: number;
  status: VendorStatus;
  serviceAreaBuildingIds?: string[];
  avgResponseHours?: number;
  avgResolutionHours?: number;
  completedJobs?: number;
  ratingAvg?: number;
  createdAt: string;
}

export interface Ownership {
  id: string;
  organizationId: string;
  unitId: string;
  ownerId: string;
  sharePercent: number;
  startDate: string;
  endDate?: string;
}

export type LeaseFrequency = 'MONTHLY' | 'QUARTERLY' | 'YEARLY';
export type LeaseStatus = 'DRAFT' | 'ACTIVE' | 'EXPIRING' | 'EXPIRED' | 'TERMINATED';

export interface DepositSettlementSummary {
  depositHeldMinor: number;
  deductionsMinor: number;
  deductionNotes: string;
  amountToReturnMinor: number;
  calculatedAt: string;
}

export interface Lease {
  id: string;
  organizationId: string;
  unitId: string;
  tenantId: string;
  startDate: string;
  endDate: string;
  rentAmountMinor: number;
  frequency: LeaseFrequency;
  dueDay: number;
  securityDepositMinor: number;
  gracePeriodDays: number;
  status: LeaseStatus;
  autoRenew: boolean;
  renewalOfLeaseId?: string;
  terminationDate?: string;
  terminationReason?: string;
  depositSettlement?: DepositSettlementSummary;
  notes: string;
  createdBy: string;
  createdAt: string;
}

export type InvoiceType =
  | 'RENT'
  | 'DEPOSIT'
  | 'LATE_FEE'
  | 'MAINTENANCE_CHARGE'
  | 'BOUNCE_FEE'
  | 'OTHER';

export type InvoiceStatus =
  | 'DRAFT'
  | 'ISSUED'
  | 'PARTIALLY_PAID'
  | 'PAID'
  | 'OVERDUE'
  | 'VOID';

export interface Invoice {
  id: string;
  organizationId: string;
  leaseId: string;
  unitId: string;
  tenantId: string;
  number: string;
  type: InvoiceType;
  periodStart: string;
  periodEnd: string;
  amountMinor: number;
  paidMinor: number;
  balanceMinor: number;
  parentInvoiceId?: string;
  dueDate: string;
  status: InvoiceStatus;
  idempotencyKey: string;
  createdAt: string;
}

export interface InvoiceSequence {
  organizationId: string;
  year: number;
  lastNumber: number;
}

export type DocumentEntityType =
  | 'LEASE'
  | 'TENANT'
  | 'OWNER'
  | 'UNIT'
  | 'VENDOR'
  | 'PAYMENT'
  | 'MAINTENANCE_TICKET'
  | 'VENDOR_JOB';

export interface Document {
  id: string;
  organizationId: string;
  entityType: DocumentEntityType;
  entityId: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  dataUrl: string;
  uploadedBy: string;
  createdAt: string;
}

export type NotificationProfileType = 'TENANT' | 'OWNER' | 'VENDOR';

export interface NotificationChannels {
  email: boolean;
  whatsapp: boolean;
  sms: boolean;
  inApp: boolean;
}

export interface NotificationPreference {
  id: string;
  organizationId: string;
  userId?: string;
  profileType: NotificationProfileType;
  profileId: string;
  channels: NotificationChannels;
  language: 'en' | 'ar';
  quietHoursStart: string;
  quietHoursEnd: string;
}

export interface Notification {
  id: string;
  organizationId: string;
  userId: string;
  title: string;
  body: string;
  link: string;
  read: boolean;
  dedupeKey?: string;
  scheduledFor?: string;
  createdAt: string;
}

export type SchedulerJobName =
  | 'backfillLedger'
  | 'updateLeaseStatuses'
  | 'markOverdueInvoices'
  | 'generateMissingInvoices'
  | 'applyLateFees'
  | 'expireSessions'
  | 'sendDueReminders'
  | 'confirmChequesDue'
  | 'createExpiryNotifications'
  | 'createAutoRenewals'
  | 'slaWatch'
  | 'approvalReminders'
  | 'expireApprovals'
  | 'expireVendorOffers'
  | 'vendorOfferReminders'
  | 'autoCloseCompleted'
  | 'generateRecurringTickets';

export interface SchedulerJobRun {
  id: string;
  organizationId: string;
  jobName: SchedulerJobName;
  lastRunAt: string;
  itemsProcessed: number;
  errorCount: number;
  lastError: string | null;
}

// =====================================
// STEP 3 BILLING, PAYMENTS, CHEQUES & LEDGER
// =====================================

export type PaymentMethod = 'CARD' | 'BANK_TRANSFER' | 'CASH' | 'CHEQUE';
export type PaymentStatus =
  | 'PENDING'
  | 'SUCCEEDED'
  | 'FAILED'
  | 'REFUNDED'
  | 'PARTIALLY_REFUNDED';
export type PaymentSource = 'GATEWAY' | 'MANUAL';

export interface Payment {
  id: string;
  organizationId: string;
  invoiceId: string;
  leaseId: string;
  tenantId: string;
  unitId: string;
  amountMinor: number;
  method: PaymentMethod;
  status: PaymentStatus;
  source: PaymentSource;
  gatewaySessionId?: string;
  gatewayRef?: string;
  reference: string;
  proofDocumentId?: string;
  receivedAt: string;
  recordedBy: string;
  failureReason?: string;
  refundReason?: string;
  refundedMinor: number;
  idempotencyKey: string;
}

export type ChequeStatus = 'RECEIVED' | 'DEPOSITED' | 'CLEARED' | 'BOUNCED';

export interface Cheque {
  id: string;
  organizationId: string;
  paymentId: string;
  chequeNumber: string;
  bankName: string;
  chequeDate: string;
  status: ChequeStatus;
  bounceReason?: string;
  updatedAt: string;
}

export interface Receipt {
  id: string;
  organizationId: string;
  paymentId: string;
  invoiceId: string;
  number: string;
  amountMinor: number;
  balanceAfterMinor: number;
  issuedAt: string;
}

export interface ReceiptSequence {
  organizationId: string;
  year: number;
  lastNumber: number;
}

export type LedgerAccount =
  | 'CASH'
  | 'ACCOUNTS_RECEIVABLE'
  | 'RENT_CLEARING'
  | 'DEPOSITS_HELD'
  | 'LATE_FEE_INCOME'
  | 'AGENCY_COMMISSION'
  | 'OWNER_PAYABLE'
  | 'BOUNCE_FEE_INCOME'
  | 'MAINTENANCE_EXPENSE'
  | 'VENDOR_PAYABLE';

export type LedgerRefType =
  | 'INVOICE'
  | 'PAYMENT'
  | 'REFUND'
  | 'VOID'
  | 'WAIVE'
  | 'CHEQUE_BOUNCE'
  | 'VENDOR_JOB'
  | 'MAINTENANCE_COST'
  | 'VENDOR_PAYMENT';

export interface LedgerEntry {
  id: string;
  organizationId: string;
  transactionId: string;
  date: string;
  account: LedgerAccount;
  debitMinor: number;
  creditMinor: number;
  ownerId?: string;
  refType: LedgerRefType;
  refId: string;
  memo: string;
  reversalOfEntryId?: string;
  createdAt: string;
}

export type GatewaySessionStatus =
  | 'OPEN'
  | 'COMPLETED'
  | 'FAILED'
  | 'EXPIRED'
  | 'PENDING_CONFIRMATION';

export interface GatewaySession {
  id: string;
  organizationId: string;
  invoiceId: string;
  amountMinor: number;
  method: PaymentMethod;
  status: GatewaySessionStatus;
  failureReason?: string;
  expiresAt: string;
  createdBy: string;
  createdAt: string;
}

export interface ProcessedWebhook {
  eventId: string;
  organizationId: string;
  eventType: string;
  processedAt: string;
}

// =====================================
// STEP 4 MAINTENANCE, APPROVALS, VENDOR JOBS & RECURRING
// =====================================

export type TicketCategory = VendorTrade;
export type TicketUrgency = 'LOW' | 'MEDIUM' | 'HIGH' | 'EMERGENCY';
export type TicketStatus =
  | 'NEW'
  | 'TRIAGED'
  | 'AWAITING_APPROVAL'
  | 'ASSIGNED'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'CLOSED'
  | 'REJECTED'
  | 'CANCELLED';

export type TicketLocation = 'inside unit' | 'common area';
export type CostResponsibility = 'OWNER' | 'TENANT' | 'AGENCY' | 'UNDETERMINED';
export type TicketSource = 'TENANT' | 'MANAGER' | 'OWNER' | 'SCHEDULED';

export interface TicketTriageInfo {
  suggestedCategory: TicketCategory;
  suggestedUrgency: TicketUrgency;
  summary: string;
  safetyRisk: boolean;
  confidence: number;
  provider: string;
  accepted: boolean;
  overriddenBy?: string;
}

export interface TicketRating {
  stars: number;
  comment?: string;
  ratedAt: string;
  ratedBy: string;
}

export interface MaintenanceTicket {
  id: string;
  organizationId: string;
  number: string;
  unitId?: string;
  buildingId: string;
  raisedBy: string;
  raisedByRole: Role;
  title: string;
  description: string;
  category: TicketCategory;
  urgency: TicketUrgency;
  status: TicketStatus;
  location: TicketLocation;
  photoDocumentIds: string[];
  preferredTimeSlots: string[];
  permissionToEnter: boolean;
  accessInstructions: string;
  estimatedCostMinor?: number;
  finalCostMinor?: number;
  costResponsibility: CostResponsibility;
  unitUninhabitable: boolean;
  previousUnitStatus?: UnitStatus;
  approvalRequestId?: string;
  vendorId?: string;
  activeJobId?: string;
  source: TicketSource;
  recurringTaskId?: string;
  triage?: TicketTriageInfo;
  rating?: TicketRating;
  reopenCount: number;
  reopenReason?: string;
  firstRespondedAt?: string;
  slaResponseDeadline: string;
  slaResolutionDeadline: string;
  slaResponseBreached?: boolean;
  slaResolutionBreached?: boolean;
  maintenanceChargeInvoiceId?: string;
  createdAt: string;
  updatedAt: string;
  closedAt?: string;
}

export interface TicketSequence {
  organizationId: string;
  year: number;
  lastNumber: number;
}

export type TicketEventType =
  | 'CREATED'
  | 'TRIAGED'
  | 'STATUS_CHANGED'
  | 'COMMENT_ADDED'
  | 'APPROVAL_REQUESTED'
  | 'APPROVAL_DECIDED'
  | 'APPROVAL_OVERRIDDEN'
  | 'APPROVAL_EXPIRED'
  | 'EMERGENCY_OWNER_NOTICE'
  | 'OWNER_DISPUTE_FLAGGED'
  | 'VENDOR_OFFERED'
  | 'VENDOR_ACCEPTED'
  | 'VENDOR_DECLINED'
  | 'VENDOR_OFFER_EXPIRED'
  | 'JOB_SCHEDULED'
  | 'JOB_STARTED'
  | 'JOB_COMPLETED'
  | 'COST_UPDATED'
  | 'VENDOR_PAID'
  | 'RATED'
  | 'REOPENED'
  | 'SLA_BREACHED'
  | 'UNIT_STATUS_CHANGED';

export interface TicketEvent {
  id: string;
  organizationId: string;
  ticketId: string;
  actorId: string;
  actorRole: Role;
  type: TicketEventType;
  payload: Record<string, unknown>;
  createdAt: string;
}

export type TicketCommentVisibility = 'PUBLIC' | 'INTERNAL';

export interface TicketComment {
  id: string;
  organizationId: string;
  ticketId: string;
  authorId: string;
  authorRole: Role;
  visibility: TicketCommentVisibility;
  body: string;
  attachmentDocumentIds: string[];
  createdAt: string;
}

export type ApprovalStatus =
  | 'PENDING'
  | 'APPROVED'
  | 'REJECTED'
  | 'EXPIRED'
  | 'OVERRIDDEN';

export interface ApprovalRequest {
  id: string;
  organizationId: string;
  ticketId: string;
  ownerId: string;
  estimatedCostMinor: number;
  status: ApprovalStatus;
  reason?: string;
  overrideReason?: string;
  respondedBy?: string;
  respondedAt?: string;
  expiresAt: string;
  reminderSentAt?: string;
  escalatedAt?: string;
  disputeFlagged?: boolean;
  disputeReason?: string;
  createdAt: string;
}

export type VendorJobStatus =
  | 'OFFERED'
  | 'ACCEPTED'
  | 'SCHEDULED'
  | 'IN_PROGRESS'
  | 'DONE'
  | 'DECLINED'
  | 'CANCELLED'
  | 'EXPIRED';

export interface CostBreakdown {
  labourMinor: number;
  materialsMinor: number;
  otherMinor: number;
}

export interface VendorJob {
  id: string;
  organizationId: string;
  ticketId: string;
  vendorId: string;
  status: VendorJobStatus;
  offeredAt: string;
  offerExpiresAt: string;
  offerReminderSentAt?: string;
  acceptedAt?: string;
  scheduledWindowStart?: string;
  scheduledWindowEnd?: string;
  startedAt?: string;
  completedAt?: string;
  declineReason?: string;
  beforePhotoIds: string[];
  afterPhotoIds: string[];
  costBreakdown?: CostBreakdown;
  finalCostMinor?: number;
  invoiceDocumentId?: string;
  vendorPaidAt?: string;
  vendorPaymentRef?: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export type RecurringFrequency = 'WEEKLY' | 'MONTHLY' | 'QUARTERLY' | 'YEARLY';

export interface RecurringTask {
  id: string;
  organizationId: string;
  buildingId: string;
  unitId?: string;
  title: string;
  description: string;
  category: TicketCategory;
  frequency: RecurringFrequency;
  nextDueDate: string;
  assignedVendorId?: string;
  active: boolean;
  lastGeneratedAt?: string;
  createdAt: string;
}

// =====================================
// AUDIT, EVENTS & RBAC
// =====================================

export type AuditAction =
  | 'CREATE'
  | 'UPDATE'
  | 'ARCHIVE'
  | 'RESTORE'
  | 'DELETE'
  | 'INVITE'
  | 'ACCEPT_INVITE'
  | 'SUSPEND'
  | 'REACTIVATE'
  | 'ACTIVATE'
  | 'RENEW'
  | 'TERMINATE'
  | 'VOID'
  | 'PAYMENT'
  | 'REFUND'
  | 'WAIVE'
  | 'BOUNCE'
  | 'REMINDER'
  | 'TRIAGE'
  | 'APPROVE'
  | 'REJECT'
  | 'OVERRIDE'
  | 'ASSIGN'
  | 'SCHEDULE'
  | 'START'
  | 'COMPLETE'
  | 'CLOSE'
  | 'REOPEN'
  | 'CANCEL'
  | 'VENDOR_PAY'
  | 'DISPUTE';

export type AuditEntityType =
  | 'ORGANIZATION'
  | 'USER'
  | 'BUILDING'
  | 'FLOOR'
  | 'UNIT'
  | 'CUSTOM_FIELD'
  | 'INVITE'
  | 'TENANT'
  | 'OWNER'
  | 'VENDOR'
  | 'OWNERSHIP'
  | 'LEASE'
  | 'INVOICE'
  | 'PAYMENT'
  | 'CHEQUE'
  | 'RECEIPT'
  | 'LEDGER'
  | 'DOCUMENT'
  | 'NOTIFICATION_PREFERENCE'
  | 'MAINTENANCE_TICKET'
  | 'APPROVAL_REQUEST'
  | 'VENDOR_JOB'
  | 'RECURRING_TASK';

export interface AuditLog {
  id: string;
  organizationId: string;
  actorId: string;
  action: AuditAction;
  entity: AuditEntityType;
  entityId: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  createdAt: string;
}

export type DomainEventType =
  | 'organization.created'
  | 'organization.updated'
  | 'organization.suspended'
  | 'organization.reactivated'
  | 'building.created'
  | 'building.updated'
  | 'building.archived'
  | 'building.restored'
  | 'floor.created'
  | 'floor.updated'
  | 'floor.deleted'
  | 'unit.created'
  | 'unit.updated'
  | 'unit.archived'
  | 'unit.restored'
  | 'unit.bulk_created'
  | 'custom_field.created'
  | 'custom_field.updated'
  | 'custom_field.deleted'
  | 'user.invited'
  | 'user.accepted_invite'
  | 'user.updated'
  | 'tenant.created'
  | 'tenant.updated'
  | 'owner.created'
  | 'owner.updated'
  | 'vendor.created'
  | 'vendor.updated'
  | 'ownership.changed'
  | 'lease.created'
  | 'lease.activated'
  | 'lease.renewed'
  | 'lease.terminated'
  | 'lease.expiring'
  | 'lease.expired'
  | 'invoice.generated'
  | 'invoice.overdue'
  | 'invoice.paid'
  | 'invoice.partially_paid'
  | 'invoice.voided'
  | 'payment.initiated'
  | 'payment.succeeded'
  | 'payment.failed'
  | 'payment.pending'
  | 'payment.refunded'
  | 'latefee.applied'
  | 'latefee.waived'
  | 'cheque.received'
  | 'cheque.cleared'
  | 'cheque.bounced'
  | 'receipt.generated'
  | 'reminder.sent'
  | 'webhook.rejected'
  | 'document.uploaded'
  | 'notification.created'
  // Step 4 Maintenance, Approvals, Vendor & Cost events
  | 'ticket.created'
  | 'ticket.triaged'
  | 'ticket.updated'
  | 'ticket.assigned'
  | 'ticket.scheduled'
  | 'ticket.started'
  | 'ticket.completed'
  | 'ticket.closed'
  | 'ticket.reopened'
  | 'ticket.rejected'
  | 'ticket.cancelled'
  | 'ticket.comment_added'
  | 'ticket.sla_breached'
  | 'approval.requested'
  | 'approval.reminded'
  | 'approval.escalated'
  | 'approval.approved'
  | 'approval.rejected'
  | 'approval.overridden'
  | 'approval.expired'
  | 'vendor.offered'
  | 'vendor.accepted'
  | 'vendor.declined'
  | 'vendor.offer_expired'
  | 'maintenance.cost_recorded'
  | 'vendor.payment_recorded';

export interface DomainEventPayload {
  eventId: string;
  organizationId: string;
  entityId: string;
  actorId: string;
  timestamp: string;
  data: Record<string, unknown>;
}

export interface DomainEvent {
  id: string;
  organizationId: string;
  type: DomainEventType;
  payload: DomainEventPayload;
  createdAt: string;
}

export interface TenantContext {
  organizationId: string;
  actorId: string;
  role: Role;
  assignedBuildingIds: string[];
}

export interface Session {
  userId: string;
  organizationId: string;
  issuedAt: string;
}

export type PermissionAction =
  | 'view'
  | 'create'
  | 'update'
  | 'archive'
  | 'delete'
  | 'manage_settings'
  | 'manage_users'
  | 'manage_orgs'
  | 'export';

export type PermissionResource =
  | 'dashboard'
  | 'organization'
  | 'platform_organizations'
  | 'user'
  | 'building'
  | 'floor'
  | 'unit'
  | 'custom_field'
  | 'audit_log'
  | 'event_log'
  | 'portal'
  | 'tenant'
  | 'owner'
  | 'vendor'
  | 'ownership'
  | 'lease'
  | 'invoice'
  | 'payment'
  | 'cheque'
  | 'ledger'
  | 'billing_settings'
  | 'document'
  | 'scheduler'
  | 'maintenance_ticket'
  | 'approval_request'
  | 'vendor_job'
  | 'recurring_task'
  | 'maintenance_report';
