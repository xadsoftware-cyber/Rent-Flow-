/**
 * Central repository registry exporting typed singleton instances.
 * To migrate to Supabase/Postgres, swap the concrete classes instantiated here.
 */
import type {
  IAccountingPeriodRepository,
  IApprovalRequestRepository,
  IAuditLogRepository,
  IBuildingRepository,
  IChequeRepository,
  ICustomFieldRepository,
  IDepositSettlementRepository,
  IDocumentRepository,
  IDomainEventRepository,
  IFloorRepository,
  IGatewaySessionRepository,
  IIntegrityCheckRepository,
  IInviteRepository,
  IInvoiceRepository,
  ILeaseRepository,
  ILedgerRepository,
  IMaintenanceTicketRepository,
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
  IAiSettingsRepository,
  IAiCallLogRepository,
  IAiFeedbackRepository,
  IExtractionJobRepository,
  IMessageDraftRepository,
  IMessageLogRepository,
  IAssistantConversationRepository,
  IInsightRepository,
} from './interfaces';
import {
  LocalAccountingPeriodRepository,
  LocalAiCallLogRepository,
  LocalAiFeedbackRepository,
  LocalAiSettingsRepository,
  LocalApprovalRequestRepository,
  LocalAssistantConversationRepository,
  LocalAuditLogRepository,
  LocalBuildingRepository,
  LocalChequeRepository,
  LocalCustomFieldRepository,
  LocalDepositSettlementRepository,
  LocalDocumentRepository,
  LocalDomainEventRepository,
  LocalExtractionJobRepository,
  LocalFloorRepository,
  LocalGatewaySessionRepository,
  LocalInsightRepository,
  LocalIntegrityCheckRepository,
  LocalInviteRepository,
  LocalInvoiceRepository,
  LocalLeaseRepository,
  LocalLedgerRepository,
  LocalMaintenanceTicketRepository,
  LocalMessageDraftRepository,
  LocalMessageLogRepository,
  LocalNotificationPreferenceRepository,
  LocalNotificationRepository,
  LocalOrganizationRepository,
  LocalOwnerAdjustmentRepository,
  LocalOwnerRepository,
  LocalOwnershipRepository,
  LocalOwnerStatementRepository,
  LocalPasswordResetRepository,
  LocalPaymentRepository,
  LocalPayoutRepository,
  LocalProcessedWebhookRepository,
  LocalReceiptRepository,
  LocalRecurringTaskRepository,
  LocalSchedulerRepository,
  LocalTenantRepository,
  LocalTicketCommentRepository,
  LocalTicketEventRepository,
  LocalUnitRepository,
  LocalUserRepository,
  LocalVendorJobRepository,
  LocalVendorRepository,
} from './localStorageRepositories';

export const organizationRepository: IOrganizationRepository = new LocalOrganizationRepository();
export const userRepository: IUserRepository = new LocalUserRepository();
export const buildingRepository: IBuildingRepository = new LocalBuildingRepository();
export const floorRepository: IFloorRepository = new LocalFloorRepository();
export const unitRepository: IUnitRepository = new LocalUnitRepository();
export const customFieldRepository: ICustomFieldRepository = new LocalCustomFieldRepository();
export const inviteRepository: IInviteRepository = new LocalInviteRepository();
export const passwordResetRepository: IPasswordResetRepository =
  new LocalPasswordResetRepository();
export const auditLogRepository: IAuditLogRepository = new LocalAuditLogRepository();
export const domainEventRepository: IDomainEventRepository = new LocalDomainEventRepository();

// Step 2 Singletons
export const tenantRepository: ITenantRepository = new LocalTenantRepository();
export const ownerRepository: IOwnerRepository = new LocalOwnerRepository();
export const vendorRepository: IVendorRepository = new LocalVendorRepository();
export const ownershipRepository: IOwnershipRepository = new LocalOwnershipRepository();
export const leaseRepository: ILeaseRepository = new LocalLeaseRepository();
export const invoiceRepository: IInvoiceRepository = new LocalInvoiceRepository();
export const documentRepository: IDocumentRepository = new LocalDocumentRepository();
export const notificationPreferenceRepository: INotificationPreferenceRepository =
  new LocalNotificationPreferenceRepository();
export const notificationRepository: INotificationRepository = new LocalNotificationRepository();
export const schedulerRepository: ISchedulerRepository = new LocalSchedulerRepository();

// Step 3 Singletons
export const paymentRepository: IPaymentRepository = new LocalPaymentRepository();
export const chequeRepository: IChequeRepository = new LocalChequeRepository();
export const receiptRepository: IReceiptRepository = new LocalReceiptRepository();
export const ledgerRepository: ILedgerRepository = new LocalLedgerRepository();
export const gatewaySessionRepository: IGatewaySessionRepository =
  new LocalGatewaySessionRepository();
export const processedWebhookRepository: IProcessedWebhookRepository =
  new LocalProcessedWebhookRepository();

// Step 4 Singletons
export const maintenanceTicketRepository: IMaintenanceTicketRepository =
  new LocalMaintenanceTicketRepository();
export const ticketEventRepository: ITicketEventRepository = new LocalTicketEventRepository();
export const ticketCommentRepository: ITicketCommentRepository =
  new LocalTicketCommentRepository();
export const approvalRequestRepository: IApprovalRequestRepository =
  new LocalApprovalRequestRepository();
export const vendorJobRepository: IVendorJobRepository = new LocalVendorJobRepository();
export const recurringTaskRepository: IRecurringTaskRepository =
  new LocalRecurringTaskRepository();

// Step 5 Singletons
export const accountingPeriodRepository: IAccountingPeriodRepository =
  new LocalAccountingPeriodRepository();
export const ownerStatementRepository: IOwnerStatementRepository =
  new LocalOwnerStatementRepository();
export const ownerAdjustmentRepository: IOwnerAdjustmentRepository =
  new LocalOwnerAdjustmentRepository();
export const payoutRepository: IPayoutRepository = new LocalPayoutRepository();
export const depositSettlementRepository: IDepositSettlementRepository =
  new LocalDepositSettlementRepository();
export const integrityCheckRepository: IIntegrityCheckRepository =
  new LocalIntegrityCheckRepository();

// Step 6 Singletons
export const aiSettingsRepository: IAiSettingsRepository = new LocalAiSettingsRepository();
export const aiCallLogRepository: IAiCallLogRepository = new LocalAiCallLogRepository();
export const aiFeedbackRepository: IAiFeedbackRepository = new LocalAiFeedbackRepository();
export const extractionJobRepository: IExtractionJobRepository =
  new LocalExtractionJobRepository();
export const messageDraftRepository: IMessageDraftRepository =
  new LocalMessageDraftRepository();
export const messageLogRepository: IMessageLogRepository = new LocalMessageLogRepository();
export const assistantConversationRepository: IAssistantConversationRepository =
  new LocalAssistantConversationRepository();
export const insightRepository: IInsightRepository = new LocalInsightRepository();

