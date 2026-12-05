/**
 * Central repository registry exporting typed singleton instances.
 * To migrate to Supabase/Postgres, swap the concrete classes instantiated here.
 */
import type {
  IApprovalRequestRepository,
  IAuditLogRepository,
  IBuildingRepository,
  IChequeRepository,
  ICustomFieldRepository,
  IDocumentRepository,
  IDomainEventRepository,
  IFloorRepository,
  IGatewaySessionRepository,
  IInviteRepository,
  IInvoiceRepository,
  ILeaseRepository,
  ILedgerRepository,
  IMaintenanceTicketRepository,
  INotificationPreferenceRepository,
  INotificationRepository,
  IOrganizationRepository,
  IOwnerRepository,
  IOwnershipRepository,
  IPasswordResetRepository,
  IPaymentRepository,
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
import {
  LocalApprovalRequestRepository,
  LocalAuditLogRepository,
  LocalBuildingRepository,
  LocalChequeRepository,
  LocalCustomFieldRepository,
  LocalDocumentRepository,
  LocalDomainEventRepository,
  LocalFloorRepository,
  LocalGatewaySessionRepository,
  LocalInviteRepository,
  LocalInvoiceRepository,
  LocalLeaseRepository,
  LocalLedgerRepository,
  LocalMaintenanceTicketRepository,
  LocalNotificationPreferenceRepository,
  LocalNotificationRepository,
  LocalOrganizationRepository,
  LocalOwnerRepository,
  LocalOwnershipRepository,
  LocalPasswordResetRepository,
  LocalPaymentRepository,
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
