/**
 * Low-level LocalStorage persistence engine for RentFlow.
 * All repository implementations read and write through this module so UI
 * components never touch browser storage directly.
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
  DepositSettlement,
  Document,
  DomainEvent,
  ExtractionJob,
  Floor,
  GatewaySession,
  Insight,
  IntegrityCheckRun,
  Invite,
  Invoice,
  InvoiceSequence,
  Lease,
  LedgerEntry,
  MaintenanceTicket,
  MessageDraft,
  MessageLog,
  Notification,
  NotificationPreference,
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
  ReceiptSequence,
  RecurringTask,
  SchedulerJobRun,
  Session,
  TenantProfile,
  TicketComment,
  TicketEvent,
  TicketSequence,
  Unit,
  User,
  VendorJob,
  VendorProfile,
} from '@/src/domain/types';

export interface RentFlowDatabase {
  version: number;
  organizations: Organization[];
  users: User[];
  buildings: Building[];
  floors: Floor[];
  units: Unit[];
  customFields: CustomFieldDefinition[];
  invites: Invite[];
  passwordResets: PasswordResetToken[];
  auditLogs: AuditLog[];
  domainEvents: DomainEvent[];
  // Step 2 tables
  tenants: TenantProfile[];
  owners: OwnerProfile[];
  vendors: VendorProfile[];
  ownerships: Ownership[];
  leases: Lease[];
  invoices: Invoice[];
  invoiceSequences: InvoiceSequence[];
  documents: Document[];
  notificationPreferences: NotificationPreference[];
  notifications: Notification[];
  schedulerJobRuns: SchedulerJobRun[];
  // Step 3 tables
  payments: Payment[];
  cheques: Cheque[];
  receipts: Receipt[];
  receiptSequences: ReceiptSequence[];
  ledgerEntries: LedgerEntry[];
  gatewaySessions: GatewaySession[];
  processedWebhooks: ProcessedWebhook[];
  // Step 4 tables
  maintenanceTickets: MaintenanceTicket[];
  ticketSequences: TicketSequence[];
  ticketEvents: TicketEvent[];
  ticketComments: TicketComment[];
  approvalRequests: ApprovalRequest[];
  vendorJobs: VendorJob[];
  recurringTasks: RecurringTask[];
  // Step 5 tables
  accountingPeriods: AccountingPeriod[];
  ownerStatements: OwnerStatement[];
  ownerAdjustments: OwnerAdjustment[];
  payouts: Payout[];
  depositSettlements: DepositSettlement[];
  integrityCheckRuns: IntegrityCheckRun[];
  // Step 6 tables
  aiSettings: AiSettings[];
  aiCallLogs: AiCallLog[];
  aiFeedbacks: AiFeedback[];
  extractionJobs: ExtractionJob[];
  messageDrafts: MessageDraft[];
  messageLogs: MessageLog[];
  assistantConversations: AssistantConversation[];
  assistantMessages: AssistantMessage[];
  insights: Insight[];
}

export const DB_STORAGE_KEY = 'rentflow_db_v1';
export const SESSION_STORAGE_KEY = 'rentflow_session_v1';
export const THEME_STORAGE_KEY = 'rentflow_theme_v1';
export const LANG_STORAGE_KEY = 'rentflow_lang_v1';
export const ARABIC_DIGITS_STORAGE_KEY = 'rentflow_arabic_digits_v1';
export const CORRUPTION_SIM_STORAGE_KEY = 'rentflow_sim_corruption_v1';

export function readDatabase(): RentFlowDatabase | null {
  try {
    const raw = window.localStorage.getItem(DB_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    return JSON.parse(raw) as RentFlowDatabase;
  } catch {
    return null;
  }
}

export function writeDatabase(db: RentFlowDatabase): void {
  window.localStorage.setItem(DB_STORAGE_KEY, JSON.stringify(db));
}

export function clearDatabase(): void {
  window.localStorage.removeItem(DB_STORAGE_KEY);
  window.localStorage.removeItem(CORRUPTION_SIM_STORAGE_KEY);
}

export function readSimulatedCorruption(): boolean {
  try {
    return window.localStorage.getItem(CORRUPTION_SIM_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function writeSimulatedCorruption(enabled: boolean): void {
  if (enabled) {
    window.localStorage.setItem(CORRUPTION_SIM_STORAGE_KEY, 'true');
  } else {
    window.localStorage.removeItem(CORRUPTION_SIM_STORAGE_KEY);
  }
}

let atomicDepth = 0;

/**
 * Executes a state mutation sequence atomically.
 * If any step (e.g. double-entry ledger balance assertion) throws,
 * the entire database snapshot is rolled back so no partial writes persist.
 */
export function runAtomically<T>(fn: () => T): T {
  if (atomicDepth > 0) {
    return fn();
  }
  const snapshotRaw = window.localStorage.getItem(DB_STORAGE_KEY);
  atomicDepth += 1;
  try {
    return fn();
  } catch (err) {
    if (snapshotRaw === null) {
      window.localStorage.removeItem(DB_STORAGE_KEY);
    } else {
      window.localStorage.setItem(DB_STORAGE_KEY, snapshotRaw);
    }
    throw err;
  } finally {
    atomicDepth -= 1;
  }
}

export function readSession(): Session | null {
  try {
    const raw = window.localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    return JSON.parse(raw) as Session;
  } catch {
    return null;
  }
}

export function writeSession(session: Session | null): void {
  if (!session) {
    window.localStorage.removeItem(SESSION_STORAGE_KEY);
    return;
  }
  window.localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
}

export function readThemePreference(): 'light' | 'dark' {
  try {
    const val = window.localStorage.getItem(THEME_STORAGE_KEY);
    return val === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

export function writeThemePreference(mode: 'light' | 'dark'): void {
  window.localStorage.setItem(THEME_STORAGE_KEY, mode);
}

export function readLanguagePreference(): 'en' | 'ar' {
  try {
    const val = window.localStorage.getItem(LANG_STORAGE_KEY);
    return val === 'ar' ? 'ar' : 'en';
  } catch {
    return 'en';
  }
}

export function writeLanguagePreference(lang: 'en' | 'ar'): void {
  window.localStorage.setItem(LANG_STORAGE_KEY, lang);
}

export function readArabicDigitsPreference(): boolean {
  try {
    return window.localStorage.getItem(ARABIC_DIGITS_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function writeArabicDigitsPreference(enabled: boolean): void {
  window.localStorage.setItem(ARABIC_DIGITS_STORAGE_KEY, enabled ? 'true' : 'false');
}
