/**
 * Accounting & Organization Data Export/Import Service.
 * - General Ledger CSV, Journal CSV, Chart of Accounts CSV (1000-5000 account codes, UTF-8 BOM, dot decimals)
 * - Full versioned JSON organization backup (strictly omitting passwordHash)
 * - Dry-run import preview & atomic import into an EMPTY organization only.
 */
import type {
  CurrencyCode,
  LedgerAccount,
  Organization,
  User,
} from '@/src/domain/types';
import { buildCsv, formatCsvDecimal } from '@/src/lib/csv';
import { AuthorizationError, ValidationError } from '@/src/lib/errors';
import { minorDecimals } from '@/src/lib/money';
import { computeStatementSnapshotHash } from '@/src/lib/snapshotHash';
import {
  buildingRepository,
  invoiceRepository,
  leaseRepository,
  ledgerRepository,
  organizationRepository,
  ownerRepository,
  unitRepository,
} from '@/src/repositories';
import {
  readDatabase,
  runAtomically,
  writeDatabase,
  type RentFlowDatabase,
} from '@/src/repositories/storageEngine';
import { auditService } from './auditService';
import { eventBus } from './eventBus';
import { LEDGER_ACCOUNTS, LEDGER_ACCOUNT_LABELS, ledgerService } from './ledgerService';
import { assertCan } from './permissionService';

export interface ChartOfAccountRow {
  code: string;
  account: LedgerAccount;
  label: string;
  normalSide: 'DEBIT' | 'CREDIT';
  category: 'ASSET' | 'LIABILITY' | 'CLEARING' | 'REVENUE' | 'EXPENSE';
  debitMinor: number;
  creditMinor: number;
  netBalanceMinor: number;
}

export const CHART_OF_ACCOUNTS: Record<
  LedgerAccount,
  { code: string; normalSide: 'DEBIT' | 'CREDIT'; category: ChartOfAccountRow['category'] }
> = {
  CASH: { code: '1000', normalSide: 'DEBIT', category: 'ASSET' },
  ACCOUNTS_RECEIVABLE: { code: '1100', normalSide: 'DEBIT', category: 'ASSET' },
  DEPOSITS_HELD: { code: '2000', normalSide: 'CREDIT', category: 'LIABILITY' },
  OWNER_PAYABLE: { code: '2100', normalSide: 'CREDIT', category: 'LIABILITY' },
  VENDOR_PAYABLE: { code: '2200', normalSide: 'CREDIT', category: 'LIABILITY' },
  RENT_CLEARING: { code: '3000', normalSide: 'CREDIT', category: 'CLEARING' },
  AGENCY_COMMISSION: { code: '4000', normalSide: 'CREDIT', category: 'REVENUE' },
  LATE_FEE_INCOME: { code: '4100', normalSide: 'CREDIT', category: 'REVENUE' },
  BOUNCE_FEE_INCOME: { code: '4200', normalSide: 'CREDIT', category: 'REVENUE' },
  MAINTENANCE_EXPENSE: { code: '5000', normalSide: 'DEBIT', category: 'EXPENSE' },
};

export interface OrganizationJsonExportPayload {
  schemaVersion: 'rentflow-org-export-v5';
  exportedAt: string;
  exportedBy: string;
  organization: Organization;
  data: {
    users: Array<Omit<User, 'passwordHash'>>;
    buildings: RentFlowDatabase['buildings'];
    floors: RentFlowDatabase['floors'];
    units: RentFlowDatabase['units'];
    customFields: RentFlowDatabase['customFields'];
    tenants: RentFlowDatabase['tenants'];
    owners: RentFlowDatabase['owners'];
    vendors: RentFlowDatabase['vendors'];
    ownerships: RentFlowDatabase['ownerships'];
    leases: RentFlowDatabase['leases'];
    invoices: RentFlowDatabase['invoices'];
    invoiceSequences: RentFlowDatabase['invoiceSequences'];
    documents: RentFlowDatabase['documents'];
    notificationPreferences: RentFlowDatabase['notificationPreferences'];
    notifications: RentFlowDatabase['notifications'];
    payments: RentFlowDatabase['payments'];
    cheques: RentFlowDatabase['cheques'];
    receipts: RentFlowDatabase['receipts'];
    receiptSequences: RentFlowDatabase['receiptSequences'];
    ledgerEntries: RentFlowDatabase['ledgerEntries'];
    maintenanceTickets: RentFlowDatabase['maintenanceTickets'];
    ticketSequences: RentFlowDatabase['ticketSequences'];
    ticketEvents: RentFlowDatabase['ticketEvents'];
    ticketComments: RentFlowDatabase['ticketComments'];
    approvalRequests: RentFlowDatabase['approvalRequests'];
    vendorJobs: RentFlowDatabase['vendorJobs'];
    recurringTasks: RentFlowDatabase['recurringTasks'];
    accountingPeriods: RentFlowDatabase['accountingPeriods'];
    ownerStatements: RentFlowDatabase['ownerStatements'];
    ownerAdjustments: RentFlowDatabase['ownerAdjustments'];
    payouts: RentFlowDatabase['payouts'];
    depositSettlements: RentFlowDatabase['depositSettlements'];
    integrityCheckRuns: RentFlowDatabase['integrityCheckRuns'];
    auditLogs: RentFlowDatabase['auditLogs'];
    domainEvents: RentFlowDatabase['domainEvents'];
    aiSettings?: RentFlowDatabase['aiSettings'];
    messageDrafts?: RentFlowDatabase['messageDrafts'];
    messageLogs?: RentFlowDatabase['messageLogs'];
    insights?: RentFlowDatabase['insights'];
  };
}

export interface OrganizationImportPreview {
  schemaVersion: string;
  sourceOrgName: string;
  sourceCurrency: CurrencyCode;
  exportedAt: string;
  targetOrgEmpty: boolean;
  targetExistingCounts: {
    buildings: number;
    units: number;
    leases: number;
    invoices: number;
    ledgerEntries: number;
  };
  counts: Record<string, number>;
}

function getOrgOrThrow(orgId: string): Organization {
  const org = organizationRepository.findById(orgId);
  if (!org) throw new ValidationError('Active organization not found.');
  return org;
}

export const exportService = {
  getChartOfAccounts(actor: User): ChartOfAccountRow[] {
    assertCan(actor, 'view', 'accounting_export');
    return LEDGER_ACCOUNTS.map((account) => {
      const meta = CHART_OF_ACCOUNTS[account];
      const bal = ledgerService.getAccountBalanceSummary(actor.organizationId, account);
      const netBalanceMinor =
        meta.normalSide === 'DEBIT' ? bal.debitMinusCreditMinor : bal.creditMinusDebitMinor;
      return {
        code: meta.code,
        account,
        label: LEDGER_ACCOUNT_LABELS[account],
        normalSide: meta.normalSide,
        category: meta.category,
        debitMinor: bal.debitMinor,
        creditMinor: bal.creditMinor,
        netBalanceMinor,
      };
    });
  },

  exportChartOfAccountsCsv(actor: User): string {
    assertCan(actor, 'export', 'accounting_export');
    const org = getOrgOrThrow(actor.organizationId);
    const dec = minorDecimals(org.currency);
    const rows = this.getChartOfAccounts(actor);

    const headers = [
      'Account Code',
      'Account Key',
      'Account Name',
      'Category',
      'Normal Side',
      `Total Debit (${org.currency})`,
      `Total Credit (${org.currency})`,
      `Net Balance (${org.currency})`,
    ];

    return buildCsv(
      headers,
      rows.map((r) => [
        r.code,
        r.account,
        r.label,
        r.category,
        r.normalSide,
        formatCsvDecimal(r.debitMinor, dec),
        formatCsvDecimal(r.creditMinor, dec),
        formatCsvDecimal(r.netBalanceMinor, dec),
      ])
    );
  },

  exportGeneralLedgerCsv(actor: User, dateFrom?: string, dateTo?: string): string {
    assertCan(actor, 'export', 'accounting_export');
    const org = getOrgOrThrow(actor.organizationId);
    const dec = minorDecimals(org.currency);
    const ownerMap = new Map(
      ownerRepository.findAll(actor.organizationId).map((o) => [o.id, o.fullName])
    );
    const entries = ledgerRepository
      .findAll(actor.organizationId)
      .filter((e) => {
        if (dateFrom && e.date < dateFrom) return false;
        if (dateTo && e.date > dateTo) return false;
        return true;
      })
      .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));

    const headers = [
      'Entry ID',
      'Transaction ID',
      'Posting Date',
      'Original Date',
      'Account Code',
      'Account Name',
      'Ref Type',
      'Ref ID',
      'Owner ID',
      'Owner Name',
      `Debit (${org.currency})`,
      `Credit (${org.currency})`,
      'Memo',
      'Reversal Of',
    ];

    return buildCsv(
      headers,
      entries.map((e) => [
        e.id,
        e.transactionId,
        e.date,
        e.originalDate ?? '',
        CHART_OF_ACCOUNTS[e.account].code,
        LEDGER_ACCOUNT_LABELS[e.account],
        e.refType,
        e.refId,
        e.ownerId ?? '',
        e.ownerId ? ownerMap.get(e.ownerId) ?? e.ownerId : '',
        formatCsvDecimal(e.debitMinor, dec),
        formatCsvDecimal(e.creditMinor, dec),
        e.memo,
        e.reversalOfEntryId ?? '',
      ])
    );
  },

  exportJournalCsv(actor: User, dateFrom?: string, dateTo?: string): string {
    assertCan(actor, 'export', 'accounting_export');
    const org = getOrgOrThrow(actor.organizationId);
    const dec = minorDecimals(org.currency);
    const entries = ledgerRepository
      .findAll(actor.organizationId)
      .filter((e) => {
        if (dateFrom && e.date < dateFrom) return false;
        if (dateTo && e.date > dateTo) return false;
        return true;
      })
      .sort((a, b) => a.date.localeCompare(b.date) || a.transactionId.localeCompare(b.transactionId));

    const headers = [
      'transactionId',
      'date',
      'account',
      'debit',
      'credit',
      'ownerId',
      'reference',
      'memo',
    ];

    return buildCsv(
      headers,
      entries.map((e) => [
        e.transactionId,
        e.date,
        `${CHART_OF_ACCOUNTS[e.account].code} ${LEDGER_ACCOUNT_LABELS[e.account]}`,
        formatCsvDecimal(e.debitMinor, dec),
        formatCsvDecimal(e.creditMinor, dec),
        e.ownerId ?? '',
        `${e.refType}:${e.refId}`,
        e.memo,
      ])
    );
  },

  exportOrganizationJson(actor: User): OrganizationJsonExportPayload {
    assertCan(actor, 'export', 'data_export');
    if (actor.role !== 'AGENCY_ADMIN' && actor.role !== 'SUPER_ADMIN') {
      throw new AuthorizationError('Only Agency Admins can export full organization JSON data.');
    }
    const db = readDatabase();
    if (!db) throw new ValidationError('Database not initialized.');
    const orgId = actor.organizationId;
    const organization = getOrgOrThrow(orgId);

    const payload: OrganizationJsonExportPayload = {
      schemaVersion: 'rentflow-org-export-v5',
      exportedAt: new Date().toISOString(),
      exportedBy: actor.id,
      organization,
      data: {
        users: db.users
          .filter((u) => u.organizationId === orgId)
          .map(({ passwordHash: _omitted, ...safeUser }) => safeUser),
        buildings: db.buildings.filter((x) => x.organizationId === orgId),
        floors: db.floors.filter((x) => x.organizationId === orgId),
        units: db.units.filter((x) => x.organizationId === orgId),
        customFields: db.customFields.filter((x) => x.organizationId === orgId),
        tenants: db.tenants.filter((x) => x.organizationId === orgId),
        owners: db.owners.filter((x) => x.organizationId === orgId),
        vendors: db.vendors.filter((x) => x.organizationId === orgId),
        ownerships: db.ownerships.filter((x) => x.organizationId === orgId),
        leases: db.leases.filter((x) => x.organizationId === orgId),
        invoices: db.invoices.filter((x) => x.organizationId === orgId),
        invoiceSequences: db.invoiceSequences.filter((x) => x.organizationId === orgId),
        documents: db.documents.filter((x) => x.organizationId === orgId),
        notificationPreferences: db.notificationPreferences.filter((x) => x.organizationId === orgId),
        notifications: db.notifications.filter((x) => x.organizationId === orgId),
        payments: db.payments.filter((x) => x.organizationId === orgId),
        cheques: db.cheques.filter((x) => x.organizationId === orgId),
        receipts: db.receipts.filter((x) => x.organizationId === orgId),
        receiptSequences: db.receiptSequences.filter((x) => x.organizationId === orgId),
        ledgerEntries: db.ledgerEntries.filter((x) => x.organizationId === orgId),
        maintenanceTickets: db.maintenanceTickets.filter((x) => x.organizationId === orgId),
        ticketSequences: db.ticketSequences.filter((x) => x.organizationId === orgId),
        ticketEvents: db.ticketEvents.filter((x) => x.organizationId === orgId),
        ticketComments: db.ticketComments.filter((x) => x.organizationId === orgId),
        approvalRequests: db.approvalRequests.filter((x) => x.organizationId === orgId),
        vendorJobs: db.vendorJobs.filter((x) => x.organizationId === orgId),
        recurringTasks: db.recurringTasks.filter((x) => x.organizationId === orgId),
        accountingPeriods: (db.accountingPeriods ?? []).filter((x) => x.organizationId === orgId),
        ownerStatements: (db.ownerStatements ?? []).filter((x) => x.organizationId === orgId),
        ownerAdjustments: (db.ownerAdjustments ?? []).filter((x) => x.organizationId === orgId),
        payouts: (db.payouts ?? []).filter((x) => x.organizationId === orgId),
        depositSettlements: (db.depositSettlements ?? []).filter((x) => x.organizationId === orgId),
        integrityCheckRuns: (db.integrityCheckRuns ?? []).filter((x) => x.organizationId === orgId),
        auditLogs: db.auditLogs.filter((x) => x.organizationId === orgId),
        domainEvents: db.domainEvents.filter((x) => x.organizationId === orgId),
        aiSettings: (db.aiSettings ?? []).filter((x) => x.organizationId === orgId),
        messageDrafts: (db.messageDrafts ?? []).filter((x) => x.organizationId === orgId),
        messageLogs: (db.messageLogs ?? []).filter((x) => x.organizationId === orgId),
        insights: (db.insights ?? []).filter((x) => x.organizationId === orgId),
      },
    };

    auditService.record({
      organizationId: orgId,
      actorId: actor.id,
      action: 'EXPORT',
      entity: 'ORGANIZATION_DATA',
      entityId: orgId,
      before: null,
      after: {
        schemaVersion: payload.schemaVersion,
        buildings: payload.data.buildings.length,
        units: payload.data.units.length,
        ledgerEntries: payload.data.ledgerEntries.length,
      },
    });

    eventBus.emit('data.exported', {
      organizationId: orgId,
      entityId: orgId,
      actorId: actor.id,
      data: { schemaVersion: payload.schemaVersion },
    });

    return payload;
  },

  parseAndValidateJson(rawJson: string): OrganizationJsonExportPayload {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      throw new ValidationError('Invalid JSON file. Please provide a valid RentFlow organization export JSON.');
    }
    if (!parsed || typeof parsed !== 'object') {
      throw new ValidationError('Invalid export structure.');
    }
    const obj = parsed as Partial<OrganizationJsonExportPayload>;
    if (obj.schemaVersion !== 'rentflow-org-export-v5' || !obj.organization || !obj.data) {
      throw new ValidationError('Unsupported export schema version. Expected rentflow-org-export-v5.');
    }
    if (!Array.isArray(obj.data.buildings) || !Array.isArray(obj.data.units) || !Array.isArray(obj.data.ledgerEntries)) {
      throw new ValidationError('Export file is missing required arrays (buildings, units, ledgerEntries).');
    }
    return obj as OrganizationJsonExportPayload;
  },

  getTargetEmptyStatus(orgId: string): {
    empty: boolean;
    existingCounts: OrganizationImportPreview['targetExistingCounts'];
  } {
    const existingCounts = {
      buildings: buildingRepository.findAll(orgId).length,
      units: unitRepository.findAll(orgId).length,
      leases: leaseRepository.findAll(orgId).length,
      invoices: invoiceRepository.findAll(orgId).length,
      ledgerEntries: ledgerRepository.findAll(orgId).length,
    };
    const empty =
      existingCounts.buildings === 0 &&
      existingCounts.units === 0 &&
      existingCounts.leases === 0 &&
      existingCounts.invoices === 0 &&
      existingCounts.ledgerEntries === 0;
    return { empty, existingCounts };
  },

  previewOrganizationImport(actor: User, rawJson: string): OrganizationImportPreview {
    assertCan(actor, 'create', 'data_export');
    const payload = this.parseAndValidateJson(rawJson);
    const targetStatus = this.getTargetEmptyStatus(actor.organizationId);

    return {
      schemaVersion: payload.schemaVersion,
      sourceOrgName: payload.organization.name,
      sourceCurrency: payload.organization.currency,
      exportedAt: payload.exportedAt,
      targetOrgEmpty: targetStatus.empty,
      targetExistingCounts: targetStatus.existingCounts,
      counts: {
        buildings: payload.data.buildings.length,
        floors: payload.data.floors?.length ?? 0,
        units: payload.data.units.length,
        tenants: payload.data.tenants?.length ?? 0,
        owners: payload.data.owners?.length ?? 0,
        vendors: payload.data.vendors?.length ?? 0,
        leases: payload.data.leases?.length ?? 0,
        invoices: payload.data.invoices?.length ?? 0,
        payments: payload.data.payments?.length ?? 0,
        ledgerEntries: payload.data.ledgerEntries.length,
        maintenanceTickets: payload.data.maintenanceTickets?.length ?? 0,
        ownerStatements: payload.data.ownerStatements?.length ?? 0,
        payouts: payload.data.payouts?.length ?? 0,
        depositSettlements: payload.data.depositSettlements?.length ?? 0,
      },
    };
  },

  importIntoEmptyOrganization(actor: User, rawJson: string): OrganizationImportPreview {
    assertCan(actor, 'create', 'data_export');
    if (actor.role !== 'AGENCY_ADMIN' && actor.role !== 'SUPER_ADMIN') {
      throw new AuthorizationError('Only Agency Admins can import organization data.');
    }

    const payload = this.parseAndValidateJson(rawJson);
    const targetOrgId = actor.organizationId;
    const status = this.getTargetEmptyStatus(targetOrgId);
    if (!status.empty) {
      throw new ValidationError(
        'Organization import is only allowed into an EMPTY organization (0 buildings, units, leases, invoices, and ledger entries).'
      );
    }

    return runAtomically(() => {
      const db = readDatabase();
      if (!db) throw new ValidationError('Database not initialized.');

      const scope = <T extends { organizationId: string }>(arr: T[] | undefined): T[] =>
        (arr ?? []).map((item) => ({ ...item, organizationId: targetOrgId }));

      db.buildings.push(...scope(payload.data.buildings));
      db.floors.push(...scope(payload.data.floors));
      db.units.push(...scope(payload.data.units));
      db.customFields.push(...scope(payload.data.customFields));
      db.tenants.push(...scope(payload.data.tenants));
      db.owners.push(...scope(payload.data.owners));
      db.vendors.push(...scope(payload.data.vendors));
      db.ownerships.push(...scope(payload.data.ownerships));
      db.leases.push(...scope(payload.data.leases));
      db.invoices.push(...scope(payload.data.invoices));
      db.invoiceSequences.push(...scope(payload.data.invoiceSequences));
      db.documents.push(...scope(payload.data.documents));
      db.notificationPreferences.push(...scope(payload.data.notificationPreferences));
      db.notifications.push(...scope(payload.data.notifications));
      db.payments.push(...scope(payload.data.payments));
      db.cheques.push(...scope(payload.data.cheques));
      db.receipts.push(...scope(payload.data.receipts));
      db.receiptSequences.push(...scope(payload.data.receiptSequences));
      db.ledgerEntries.push(...scope(payload.data.ledgerEntries));
      db.maintenanceTickets.push(...scope(payload.data.maintenanceTickets));
      db.ticketSequences.push(...scope(payload.data.ticketSequences));
      db.ticketEvents.push(...scope(payload.data.ticketEvents));
      db.ticketComments.push(...scope(payload.data.ticketComments));
      db.approvalRequests.push(...scope(payload.data.approvalRequests));
      db.vendorJobs.push(...scope(payload.data.vendorJobs));
      db.recurringTasks.push(...scope(payload.data.recurringTasks));
      if (!db.accountingPeriods) db.accountingPeriods = [];
      db.accountingPeriods.push(...scope(payload.data.accountingPeriods));
      if (!db.ownerStatements) db.ownerStatements = [];
      db.ownerStatements.push(
        ...(payload.data.ownerStatements ?? []).map((stmt) => {
          const isLocked = stmt.status === 'FINAL' || stmt.status === 'PAID';
          const hashValidBeforeImport = Boolean(
            stmt.snapshotHash && stmt.snapshotHash === computeStatementSnapshotHash(stmt)
          );
          const rescoped = { ...stmt, organizationId: targetOrgId };
          if (isLocked && hashValidBeforeImport) {
            rescoped.snapshotHash = computeStatementSnapshotHash(rescoped);
          }
          return rescoped;
        })
      );
      if (!db.ownerAdjustments) db.ownerAdjustments = [];
      db.ownerAdjustments.push(...scope(payload.data.ownerAdjustments));
      if (!db.payouts) db.payouts = [];
      db.payouts.push(...scope(payload.data.payouts));
      if (!db.depositSettlements) db.depositSettlements = [];
      db.depositSettlements.push(...scope(payload.data.depositSettlements));
      if (!db.integrityCheckRuns) db.integrityCheckRuns = [];
      db.integrityCheckRuns.push(...scope(payload.data.integrityCheckRuns));
      if (!db.aiSettings) db.aiSettings = [];
      db.aiSettings.push(...scope(payload.data.aiSettings));
      if (!db.messageDrafts) db.messageDrafts = [];
      db.messageDrafts.push(...scope(payload.data.messageDrafts));
      if (!db.messageLogs) db.messageLogs = [];
      db.messageLogs.push(...scope(payload.data.messageLogs));
      if (!db.insights) db.insights = [];
      db.insights.push(...scope(payload.data.insights));

      writeDatabase(db);

      auditService.record({
        organizationId: targetOrgId,
        actorId: actor.id,
        action: 'IMPORT',
        entity: 'ORGANIZATION_DATA',
        entityId: targetOrgId,
        before: { empty: true },
        after: {
          sourceOrgName: payload.organization.name,
          buildings: payload.data.buildings.length,
          units: payload.data.units.length,
          ledgerEntries: payload.data.ledgerEntries.length,
        },
      });

      eventBus.emit('data.imported', {
        organizationId: targetOrgId,
        entityId: targetOrgId,
        actorId: actor.id,
        data: { sourceOrgName: payload.organization.name },
      });

      return this.previewOrganizationImport(actor, rawJson);
    });
  },
};
