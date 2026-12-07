/**
 * Seed data builder and initializer for RentFlow (Steps 1, 2 & 3).
 * Creates 2 isolated organizations ("Gulf Prime Realty" and "Skyline Estates"),
 * 1 platform Super Admin, buildings, floors, units, custom field definitions,
 * 8 owners (with 60/40 co-ownership), 15 tenants, 3 vendors, leases with
 * generated invoice schedules, documents, notification preferences, plus
 * Step 3 payments, cheques, receipts, late fees, bounce fees, refunds,
 * and balanced double-entry ledger history.
 */
import type {
  AiCallLog,
  AiFeedback,
  AiSettings,
  ApprovalRequest,
  AssistantConversation,
  AssistantMessage,
  AuditLog,
  Building,
  CustomFieldDefinition,
  Document,
  DomainEvent,
  ExtractionJob,
  Floor,
  Insight,
  Invoice,
  InvoiceSequence,
  Lease,
  LeaseFrequency,
  LeaseStatus,
  MaintenanceTicket,
  MessageDraft,
  MessageLog,
  Notification,
  NotificationPreference,
  Organization,
  OwnerProfile,
  Ownership,
  RecurringTask,
  TenantProfile,
  TicketComment,
  TicketEvent,
  Unit,
  UnitStatus,
  UnitType,
  User,
  VendorJob,
  VendorProfile,
} from '@/src/domain/types';
import { addDaysIso, addMonthsIso, currentYearMonth, todayIsoDate } from '@/src/lib/date';
import { hashPassword } from '@/src/lib/hash';
import { generateId, generateToken } from '@/src/lib/id';
import { generateLeaseInvoiceSchedule } from '@/src/lib/invoiceSchedule';
import {
  computeBalanceMinor,
  deriveInvoiceStatus,
  getOrgBillingSettings,
} from '@/src/lib/invoiceStatus';
import {
  computeSlaDeadlines,
  DEFAULT_MAINTENANCE_SETTINGS,
  getOrgMaintenanceSettings,
} from '@/src/lib/maintenanceSettings';
import { DEFAULT_FINANCIAL_SETTINGS, getOrgFinancialSettings } from '@/src/lib/financialSettings';
import { formatMoneyMinor, fromMinorUnits } from '@/src/lib/money';
import { accountingPeriodService } from '@/src/services/accountingPeriodService';
import { auditService } from '@/src/services/auditService';
import { billingService } from '@/src/services/billingService';
import { determineCollectionStage } from '@/src/services/collectionService';
import { depositSettlementService } from '@/src/services/depositSettlementService';
import { eventBus } from '@/src/services/eventBus';
import { insightService } from '@/src/services/insightService';
import { integrityService } from '@/src/services/integrityService';
import { ledgerService } from '@/src/services/ledgerService';
import { mockGatewayActions } from '@/src/services/mockGateway';
import { narrativeService } from '@/src/services/narrativeService';
import { payoutService } from '@/src/services/payoutService';
import { statementService } from '@/src/services/statementService';
import {
  aiCallLogRepository,
  aiFeedbackRepository,
  aiSettingsRepository,
  approvalRequestRepository,
  assistantConversationRepository,
  buildingRepository,
  documentRepository,
  extractionJobRepository,
  gatewaySessionRepository,
  insightRepository,
  invoiceRepository,
  maintenanceTicketRepository,
  messageDraftRepository,
  messageLogRepository,
  ownerRepository,
  ownerStatementRepository,
  paymentRepository,
  receiptRepository,
  recurringTaskRepository,
  tenantRepository,
  ticketCommentRepository,
  ticketEventRepository,
  unitRepository,
  userRepository,
  vendorJobRepository,
  vendorRepository,
} from './index';
import {
  readDatabase,
  writeDatabase,
  writeSession,
  writeSimulatedCorruption,
  type RentFlowDatabase,
} from './storageEngine';
import { getActiveTenantOrganizationId, setActiveTenantOrganizationId } from './tenantScope';

export interface DemoAccountInfo {
  label: string;
  email: string;
  password: string;
  role: User['role'];
  organizationName: string;
  scopeSummary: string;
}

export const DEMO_ACCOUNTS: DemoAccountInfo[] = [
  {
    label: 'Super Admin',
    email: 'super@rentflow.io',
    password: 'Password123!',
    role: 'SUPER_ADMIN',
    organizationName: 'RentFlow Platform',
    scopeSummary: 'All organizations, plans & limits',
  },
  {
    label: 'Agency Admin (Gulf Prime)',
    email: 'admin@gulfprime.ae',
    password: 'Password123!',
    role: 'AGENCY_ADMIN',
    organizationName: 'Gulf Prime Realty',
    scopeSummary: '3 buildings · 24 units · 17 active leases',
  },
  {
    label: 'Manager Nadia (Gulf Prime)',
    email: 'nadia@gulfprime.ae',
    password: 'Password123!',
    role: 'BUILDING_MANAGER',
    organizationName: 'Gulf Prime Realty',
    scopeSummary: 'Assigned: Marina One & Palm Plaza',
  },
  {
    label: 'Manager Omar (Gulf Prime)',
    email: 'omar@gulfprime.ae',
    password: 'Password123!',
    role: 'BUILDING_MANAGER',
    organizationName: 'Gulf Prime Realty',
    scopeSummary: 'Assigned: Creek Residences only',
  },
  {
    label: 'Agency Admin (Skyline)',
    email: 'admin@skylineestates.com',
    password: 'Password123!',
    role: 'AGENCY_ADMIN',
    organizationName: 'Skyline Estates',
    scopeSummary: '1 building · 6 units · 2 leases · USD',
  },
  {
    label: 'Property Owner (Khalid)',
    email: 'owner@gulfprime.ae',
    password: 'Password123!',
    role: 'OWNER',
    organizationName: 'Gulf Prime Realty',
    scopeSummary: 'Owner portal: collections, ledger share & 3 units (60/40)',
  },
  {
    label: 'Tenant (Layla Hassan)',
    email: 'tenant@gulfprime.ae',
    password: 'Password123!',
    role: 'TENANT',
    organizationName: 'Gulf Prime Realty',
    scopeSummary: 'Tenant portal: pay invoices online, receipts & docs',
  },
  {
    label: 'Maintenance Vendor',
    email: 'vendor@gulfprime.ae',
    password: 'Password123!',
    role: 'VENDOR',
    organizationName: 'Gulf Prime Realty',
    scopeSummary: 'Vendor Portal: job offers, schedule, photos & payouts',
  },
];

function buildStep1And2Database(): RentFlowDatabase {
  const now = new Date();
  const today = todayIsoDate();
  const daysAgoIso = (days: number): string =>
    new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString();

  const defaultPassHash = hashPassword('Password123!');

  const organizations: Organization[] = [
    {
      id: 'org_gulf_prime',
      name: 'Gulf Prime Realty',
      logo: '',
      brandColor: '#0f766e',
      currency: 'AED',
      locale: 'en-AE',
      plan: 'STARTER',
      unitLimit: 40,
      status: 'ACTIVE',
      createdAt: daysAgoIso(45),
      lateFeePolicy: {
        type: 'PERCENT',
        amountMinor: 0,
        percent: 5,
        graceDays: 5,
        capMinor: 50000,
        appliesTo: 'RENT',
      },
      commissionPercent: 10,
      allowPartialPayments: true,
      minPartialPaymentMinor: 50000,
      enabledPaymentMethods: ['CARD', 'BANK_TRANSFER', 'CASH', 'CHEQUE'],
      chequeBounceFeeMinor: 50000,
      lateFeeIncomeSharedWithOwner: false,
      refundWaiveAdminThresholdMinor: 250000,
      ...DEFAULT_MAINTENANCE_SETTINGS,
      ...DEFAULT_FINANCIAL_SETTINGS,
      defaultLanguage: 'en',
      emergencyPhone: '+971 800 736835',
    },
    {
      id: 'org_skyline',
      name: 'Skyline Estates',
      logo: '',
      brandColor: '#1d4ed8',
      currency: 'USD',
      locale: 'en-US',
      plan: 'STARTER',
      unitLimit: 10,
      status: 'ACTIVE',
      createdAt: daysAgoIso(30),
      lateFeePolicy: {
        type: 'FLAT',
        amountMinor: 10000,
        percent: 0,
        graceDays: 5,
        capMinor: 25000,
        appliesTo: 'RENT',
      },
      commissionPercent: 8,
      allowPartialPayments: true,
      minPartialPaymentMinor: 25000,
      enabledPaymentMethods: ['CARD', 'BANK_TRANSFER', 'CASH', 'CHEQUE'],
      chequeBounceFeeMinor: 15000,
      lateFeeIncomeSharedWithOwner: false,
      refundWaiveAdminThresholdMinor: 150000,
      ...DEFAULT_MAINTENANCE_SETTINGS,
      ...DEFAULT_FINANCIAL_SETTINGS,
      defaultLanguage: 'en',
      emergencyPhone: '+1 800 555 0199',
    },
  ];

  const users: User[] = [
    {
      id: 'usr_super_1',
      organizationId: 'platform',
      name: 'Samira Rahman',
      email: 'super@rentflow.io',
      phone: '+971 50 100 0001',
      role: 'SUPER_ADMIN',
      passwordHash: defaultPassHash,
      status: 'ACTIVE',
      assignedBuildingIds: [],
      language: 'en',
      createdAt: daysAgoIso(60),
    },
    {
      id: 'usr_gp_admin',
      organizationId: 'org_gulf_prime',
      name: 'Tariq Al Mansoor',
      email: 'admin@gulfprime.ae',
      phone: '+971 50 234 8810',
      role: 'AGENCY_ADMIN',
      passwordHash: defaultPassHash,
      status: 'ACTIVE',
      assignedBuildingIds: [],
      language: 'en',
      createdAt: daysAgoIso(45),
    },
    {
      id: 'usr_gp_mgr_1',
      organizationId: 'org_gulf_prime',
      name: 'Nadia Haddad',
      email: 'nadia@gulfprime.ae',
      phone: '+971 52 441 9012',
      role: 'BUILDING_MANAGER',
      passwordHash: defaultPassHash,
      status: 'ACTIVE',
      assignedBuildingIds: ['bld_gp_marina', 'bld_gp_palm'],
      language: 'en',
      createdAt: daysAgoIso(40),
    },
    {
      id: 'usr_gp_mgr_2',
      organizationId: 'org_gulf_prime',
      name: 'Omar Farooq',
      email: 'omar@gulfprime.ae',
      phone: '+971 55 812 3304',
      role: 'BUILDING_MANAGER',
      passwordHash: defaultPassHash,
      status: 'ACTIVE',
      assignedBuildingIds: ['bld_gp_creek'],
      language: 'en',
      createdAt: daysAgoIso(38),
    },
    {
      id: 'usr_gp_owner',
      organizationId: 'org_gulf_prime',
      name: 'Khalid Al Qasimi',
      email: 'owner@gulfprime.ae',
      phone: '+971 50 778 1122',
      role: 'OWNER',
      passwordHash: defaultPassHash,
      status: 'ACTIVE',
      assignedBuildingIds: [],
      language: 'en',
      createdAt: daysAgoIso(25),
    },
    {
      id: 'usr_gp_tenant',
      organizationId: 'org_gulf_prime',
      name: 'Layla Hassan',
      email: 'tenant@gulfprime.ae',
      phone: '+971 56 320 9944',
      role: 'TENANT',
      passwordHash: defaultPassHash,
      status: 'ACTIVE',
      assignedBuildingIds: [],
      language: 'en',
      createdAt: daysAgoIso(20),
    },
    {
      id: 'usr_gp_vendor',
      organizationId: 'org_gulf_prime',
      name: 'Apex MEP Services',
      email: 'vendor@gulfprime.ae',
      phone: '+971 4 388 7700',
      role: 'VENDOR',
      passwordHash: defaultPassHash,
      status: 'ACTIVE',
      assignedBuildingIds: [],
      language: 'en',
      createdAt: daysAgoIso(18),
    },
    {
      id: 'usr_sl_admin',
      organizationId: 'org_skyline',
      name: 'Elena Vance',
      email: 'admin@skylineestates.com',
      phone: '+1 415 890 4420',
      role: 'AGENCY_ADMIN',
      passwordHash: defaultPassHash,
      status: 'ACTIVE',
      assignedBuildingIds: [],
      language: 'en',
      createdAt: daysAgoIso(30),
    },
  ];

  const buildings: Building[] = [
    {
      id: 'bld_gp_marina',
      organizationId: 'org_gulf_prime',
      name: 'Marina One Tower',
      address: 'Plot 14, Al Marsa Street, Dubai Marina',
      city: 'Dubai',
      managerIds: ['usr_gp_mgr_1'],
      amenities: ['Swimming Pool', '24/7 Concierge', 'Covered Parking', 'Fitness Center'],
      photos: ['/src/assets/images/building_marina_tower_1796385695632.jpg'],
      customFields: {},
      status: 'ACTIVE',
      createdAt: daysAgoIso(42),
    },
    {
      id: 'bld_gp_creek',
      organizationId: 'org_gulf_prime',
      name: 'Creek Limestone Residences',
      address: '88 Harbour Promenade, Dubai Creek Harbour',
      city: 'Dubai',
      managerIds: ['usr_gp_mgr_2'],
      amenities: ['Courtyard Garden', 'Covered Parking', 'Kids Play Area', 'Security Desk'],
      photos: ['/src/assets/images/building_creek_residences_1796385708371.jpg'],
      customFields: {},
      status: 'ACTIVE',
      createdAt: daysAgoIso(38),
    },
    {
      id: 'bld_gp_palm',
      organizationId: 'org_gulf_prime',
      name: 'Palm Boulevard Plaza',
      address: 'Crescent West 22, Palm Jumeirah',
      city: 'Dubai',
      managerIds: ['usr_gp_mgr_1'],
      amenities: ['Retail Podium', 'Visitor Parking', 'Chiller Free', 'EV Chargers'],
      photos: [],
      customFields: {},
      status: 'ACTIVE',
      createdAt: daysAgoIso(32),
    },
    {
      id: 'bld_sl_heights',
      organizationId: 'org_skyline',
      name: 'Skyline Heights',
      address: '240 Market Street, Suite North',
      city: 'San Francisco',
      managerIds: [],
      amenities: ['Rooftop Lounge', 'Bike Storage', 'Package Locker', 'Keyless Entry'],
      photos: ['/src/assets/images/building_skyline_heights_1796385696757.jpg'],
      customFields: {},
      status: 'ACTIVE',
      createdAt: daysAgoIso(28),
    },
  ];

  const floors: Floor[] = [
    { id: 'flr_gp_m_1', organizationId: 'org_gulf_prime', buildingId: 'bld_gp_marina', number: 1, label: 'Floor 1 (Podium)' },
    { id: 'flr_gp_m_2', organizationId: 'org_gulf_prime', buildingId: 'bld_gp_marina', number: 2, label: 'Floor 2' },
    { id: 'flr_gp_m_3', organizationId: 'org_gulf_prime', buildingId: 'bld_gp_marina', number: 3, label: 'Floor 3' },
    { id: 'flr_gp_m_4', organizationId: 'org_gulf_prime', buildingId: 'bld_gp_marina', number: 4, label: 'Floor 4 (Penthouse)' },
    { id: 'flr_gp_c_1', organizationId: 'org_gulf_prime', buildingId: 'bld_gp_creek', number: 1, label: 'Floor 1' },
    { id: 'flr_gp_c_2', organizationId: 'org_gulf_prime', buildingId: 'bld_gp_creek', number: 2, label: 'Floor 2' },
    { id: 'flr_gp_c_3', organizationId: 'org_gulf_prime', buildingId: 'bld_gp_creek', number: 3, label: 'Floor 3' },
    { id: 'flr_gp_c_4', organizationId: 'org_gulf_prime', buildingId: 'bld_gp_creek', number: 4, label: 'Floor 4' },
    { id: 'flr_gp_p_1', organizationId: 'org_gulf_prime', buildingId: 'bld_gp_palm', number: 1, label: 'Ground Retail' },
    { id: 'flr_gp_p_2', organizationId: 'org_gulf_prime', buildingId: 'bld_gp_palm', number: 2, label: 'Mezzanine Offices' },
    { id: 'flr_gp_p_3', organizationId: 'org_gulf_prime', buildingId: 'bld_gp_palm', number: 3, label: 'Residential Level 3' },
    { id: 'flr_gp_p_4', organizationId: 'org_gulf_prime', buildingId: 'bld_gp_palm', number: 4, label: 'Residential Level 4' },
    { id: 'flr_sl_1', organizationId: 'org_skyline', buildingId: 'bld_sl_heights', number: 1, label: 'Floor 1' },
    { id: 'flr_sl_2', organizationId: 'org_skyline', buildingId: 'bld_sl_heights', number: 2, label: 'Floor 2' },
    { id: 'flr_sl_3', organizationId: 'org_skyline', buildingId: 'bld_sl_heights', number: 3, label: 'Floor 3' },
  ];

  const customFields: CustomFieldDefinition[] = [
    {
      id: 'cfd_gp_parking',
      organizationId: 'org_gulf_prime',
      entity: 'UNIT',
      key: 'parking_slot',
      label: 'Parking slot',
      type: 'text',
      options: [],
      required: false,
    },
    {
      id: 'cfd_gp_meter',
      organizationId: 'org_gulf_prime',
      entity: 'UNIT',
      key: 'meter_number',
      label: 'Meter number',
      type: 'text',
      options: [],
      required: true,
    },
  ];

  const makeUnit = (
    id: string,
    organizationId: string,
    buildingId: string,
    floorId: string,
    unitNumber: string,
    type: UnitType,
    bedrooms: number,
    bathrooms: number,
    areaSqft: number,
    furnished: boolean,
    rentMajor: number,
    status: UnitStatus,
    parking: string,
    meter: string,
    createdDaysAgo: number
  ): Unit => ({
    id,
    organizationId,
    buildingId,
    floorId,
    unitNumber,
    type,
    bedrooms,
    bathrooms,
    areaSqft,
    furnished,
    baseRentMinor: rentMajor * 100,
    status,
    customFields: organizationId === 'org_gulf_prime' ? { parking_slot: parking, meter_number: meter } : {},
    photos: [],
    archived: false,
    createdAt: daysAgoIso(createdDaysAgo),
  });

  // Align unit statuses with seeded active/expiring/draft/vacant leases:
  // Occupied (17): gp_01, 03, 05, 07, 08, 09, 10, 12, 13, 16, 17, 19, 20, 21, 22, 23, 24
  // Reserved (1 for DRAFT): gp_04
  // Maintenance (2): gp_06, gp_14
  // Vacant (4): gp_02, gp_11, gp_15, gp_18
  const units: Unit[] = [
    makeUnit('unt_gp_01', 'org_gulf_prime', 'bld_gp_marina', 'flr_gp_m_1', '101', 'STUDIO', 0, 1, 520, true, 6500, 'OCCUPIED', 'B1-01', 'DEWA-40101', 26),
    makeUnit('unt_gp_02', 'org_gulf_prime', 'bld_gp_marina', 'flr_gp_m_1', '102', 'APARTMENT', 1, 1, 790, true, 8800, 'VACANT', 'B1-02', 'DEWA-40102', 26),
    makeUnit('unt_gp_03', 'org_gulf_prime', 'bld_gp_marina', 'flr_gp_m_2', '201', 'APARTMENT', 2, 2, 1180, false, 12500, 'OCCUPIED', 'B1-03', 'DEWA-40201', 22),
    makeUnit('unt_gp_04', 'org_gulf_prime', 'bld_gp_marina', 'flr_gp_m_2', '202', 'APARTMENT', 2, 2, 1210, true, 13200, 'RESERVED', 'B1-04', 'DEWA-40202', 20),
    makeUnit('unt_gp_05', 'org_gulf_prime', 'bld_gp_marina', 'flr_gp_m_3', '321', 'APARTMENT', 1, 2, 840, false, 9400, 'OCCUPIED', 'B2-01', 'DEWA-40321', 15),
    makeUnit('unt_gp_06', 'org_gulf_prime', 'bld_gp_marina', 'flr_gp_m_3', '322', 'APARTMENT', 3, 3, 1650, true, 17500, 'MAINTENANCE', 'B2-02', 'DEWA-40322', 14),
    makeUnit('unt_gp_07', 'org_gulf_prime', 'bld_gp_marina', 'flr_gp_m_4', '401', 'PENTHOUSE', 4, 4, 3100, true, 32000, 'OCCUPIED', 'VIP-01', 'DEWA-40401', 10),
    makeUnit('unt_gp_08', 'org_gulf_prime', 'bld_gp_marina', 'flr_gp_m_4', '402', 'PENTHOUSE', 3, 4, 2750, true, 28500, 'OCCUPIED', 'VIP-02', 'DEWA-40402', 6),

    makeUnit('unt_gp_09', 'org_gulf_prime', 'bld_gp_creek', 'flr_gp_c_1', '101', 'STUDIO', 0, 1, 495, false, 5800, 'OCCUPIED', 'C1-01', 'DEWA-50101', 28),
    makeUnit('unt_gp_10', 'org_gulf_prime', 'bld_gp_creek', 'flr_gp_c_1', '102', 'APARTMENT', 1, 1, 760, true, 8200, 'OCCUPIED', 'C1-02', 'DEWA-50102', 25),
    makeUnit('unt_gp_11', 'org_gulf_prime', 'bld_gp_creek', 'flr_gp_c_2', '201', 'APARTMENT', 2, 2, 1120, false, 11400, 'VACANT', 'C1-03', 'DEWA-50201', 19),
    makeUnit('unt_gp_12', 'org_gulf_prime', 'bld_gp_creek', 'flr_gp_c_2', '202', 'APARTMENT', 2, 2, 1140, true, 11900, 'OCCUPIED', 'C1-04', 'DEWA-50202', 17),
    makeUnit('unt_gp_13', 'org_gulf_prime', 'bld_gp_creek', 'flr_gp_c_3', '301', 'APARTMENT', 2, 2, 1150, false, 11600, 'OCCUPIED', 'C2-01', 'DEWA-50301', 12),
    makeUnit('unt_gp_14', 'org_gulf_prime', 'bld_gp_creek', 'flr_gp_c_3', '302', 'APARTMENT', 3, 3, 1520, true, 15400, 'MAINTENANCE', 'C2-02', 'DEWA-50302', 9),
    makeUnit('unt_gp_15', 'org_gulf_prime', 'bld_gp_creek', 'flr_gp_c_4', '401', 'APARTMENT', 3, 3, 1580, false, 15900, 'VACANT', 'C2-03', 'DEWA-50401', 5),
    makeUnit('unt_gp_16', 'org_gulf_prime', 'bld_gp_creek', 'flr_gp_c_4', '402', 'PENTHOUSE', 4, 4, 2600, true, 24000, 'OCCUPIED', 'C2-04', 'DEWA-50402', 3),

    makeUnit('unt_gp_17', 'org_gulf_prime', 'bld_gp_palm', 'flr_gp_p_1', 'G-01', 'SHOP', 0, 1, 980, false, 14500, 'OCCUPIED', 'R-01', 'DEWA-60001', 29),
    makeUnit('unt_gp_18', 'org_gulf_prime', 'bld_gp_palm', 'flr_gp_p_1', 'G-02', 'SHOP', 0, 1, 1240, false, 18200, 'VACANT', 'R-02', 'DEWA-60002', 24),
    makeUnit('unt_gp_19', 'org_gulf_prime', 'bld_gp_palm', 'flr_gp_p_2', 'M-101', 'OFFICE', 0, 1, 890, true, 10800, 'OCCUPIED', 'O-01', 'DEWA-60101', 21),
    makeUnit('unt_gp_20', 'org_gulf_prime', 'bld_gp_palm', 'flr_gp_p_2', 'M-102', 'OFFICE', 0, 1, 1050, false, 12200, 'OCCUPIED', 'O-02', 'DEWA-60102', 16),
    makeUnit('unt_gp_21', 'org_gulf_prime', 'bld_gp_palm', 'flr_gp_p_3', '301', 'APARTMENT', 1, 2, 870, true, 9600, 'OCCUPIED', 'P-01', 'DEWA-60301', 11),
    makeUnit('unt_gp_22', 'org_gulf_prime', 'bld_gp_palm', 'flr_gp_p_3', '302', 'APARTMENT', 2, 2, 1280, true, 13800, 'OCCUPIED', 'P-02', 'DEWA-60302', 7),
    makeUnit('unt_gp_23', 'org_gulf_prime', 'bld_gp_palm', 'flr_gp_p_4', '401', 'APARTMENT', 2, 3, 1340, false, 14100, 'OCCUPIED', 'P-03', 'DEWA-60401', 2),
    makeUnit('unt_gp_24', 'org_gulf_prime', 'bld_gp_palm', 'flr_gp_p_4', '402', 'PENTHOUSE', 3, 4, 2420, true, 26500, 'OCCUPIED', 'P-04', 'DEWA-60402', 1),

    makeUnit('unt_sl_01', 'org_skyline', 'bld_sl_heights', 'flr_sl_1', '101', 'STUDIO', 0, 1, 480, true, 2400, 'OCCUPIED', '', '', 24),
    makeUnit('unt_sl_02', 'org_skyline', 'bld_sl_heights', 'flr_sl_1', '102', 'APARTMENT', 1, 1, 690, false, 3100, 'VACANT', '', '', 20),
    makeUnit('unt_sl_03', 'org_skyline', 'bld_sl_heights', 'flr_sl_2', '201', 'APARTMENT', 2, 2, 960, false, 4150, 'VACANT', '', '', 14),
    makeUnit('unt_sl_04', 'org_skyline', 'bld_sl_heights', 'flr_sl_2', '202', 'APARTMENT', 2, 2, 980, true, 4350, 'MAINTENANCE', '', '', 8),
    makeUnit('unt_sl_05', 'org_skyline', 'bld_sl_heights', 'flr_sl_3', '301', 'APARTMENT', 2, 2, 1020, false, 4500, 'VACANT', '', '', 4),
    makeUnit('unt_sl_06', 'org_skyline', 'bld_sl_heights', 'flr_sl_3', '302', 'PENTHOUSE', 3, 3, 1540, true, 6800, 'RESERVED', '', '', 2),
  ];

  // =====================================
  // STEP 2 SEED: OWNERS (8 Gulf Prime + 2 Skyline)
  // =====================================
  const owners: OwnerProfile[] = [
    {
      id: 'own_gp_01',
      organizationId: 'org_gulf_prime',
      userId: 'usr_gp_owner',
      fullName: 'Khalid Al Qasimi',
      email: 'owner@gulfprime.ae',
      phone: '+971 50 778 1122',
      nationalId: '784-1982-4410982-1',
      bankName: 'Emirates NBD',
      ibanOrAccount: 'AE070260001014582910301',
      maintenanceApprovalLimitMinor: 500000,
      notes: 'Co-owns Unit 101 (60%) and wholly owns Units 102 & 201 in Marina One.',
      status: 'ACTIVE',
      createdAt: daysAgoIso(44),
    },
    {
      id: 'own_gp_02',
      organizationId: 'org_gulf_prime',
      fullName: 'Mariam Al Dhaheri',
      email: 'mariam.dhaheri@invest.ae',
      phone: '+971 50 612 3301',
      nationalId: '784-1986-2291044-2',
      bankName: 'Abu Dhabi Commercial Bank',
      ibanOrAccount: 'AE410030011223344556601',
      maintenanceApprovalLimitMinor: 350000,
      notes: 'Co-owns Unit 101 (40%) with Khalid Al Qasimi.',
      status: 'ACTIVE',
      createdAt: daysAgoIso(44),
    },
    {
      id: 'own_gp_03',
      organizationId: 'org_gulf_prime',
      fullName: 'Faisal Bin Zayed Holdings',
      email: 'portfolio@faisalholdings.ae',
      phone: '+971 4 332 1800',
      nationalId: 'CN-2019-88412',
      bankName: 'Dubai Islamic Bank',
      ibanOrAccount: 'AE190240005112233445502',
      maintenanceApprovalLimitMinor: 1000000,
      notes: 'Institutional investor holding Marina One penthouses.',
      status: 'ACTIVE',
      createdAt: daysAgoIso(41),
    },
    {
      id: 'own_gp_04',
      organizationId: 'org_gulf_prime',
      fullName: 'Rania Khoury',
      email: 'rania.khoury@mail.ae',
      phone: '+971 55 901 7743',
      nationalId: '784-1979-5501928-4',
      bankName: 'Mashreq Bank',
      ibanOrAccount: 'AE830330000019002847101',
      maintenanceApprovalLimitMinor: 250000,
      notes: 'Prefers quarterly rent statements.',
      status: 'ACTIVE',
      createdAt: daysAgoIso(39),
    },
    {
      id: 'own_gp_05',
      organizationId: 'org_gulf_prime',
      fullName: 'Al Noor Capital Partners',
      email: 'assets@alnoorcapital.ae',
      phone: '+971 4 550 9010',
      nationalId: 'CN-2021-44019',
      bankName: 'First Abu Dhabi Bank',
      ibanOrAccount: 'AE550351001002345678901',
      maintenanceApprovalLimitMinor: 750000,
      notes: 'Commercial retail & office units in Palm Boulevard Plaza.',
      status: 'ACTIVE',
      createdAt: daysAgoIso(36),
    },
    {
      id: 'own_gp_06',
      organizationId: 'org_gulf_prime',
      fullName: 'Yusuf Al Suwaidi',
      email: 'yusuf.suwaidi@emirates.ae',
      phone: '+971 52 339 4410',
      nationalId: '784-1988-7731209-1',
      bankName: 'Emirates NBD',
      ibanOrAccount: 'AE220260001018890123401',
      maintenanceApprovalLimitMinor: 300000,
      notes: 'Creek Limestone Residences investor.',
      status: 'ACTIVE',
      createdAt: daysAgoIso(33),
    },
    {
      id: 'own_gp_07',
      organizationId: 'org_gulf_prime',
      fullName: 'Huda Al Hashimi',
      email: 'huda.hashimi@outlook.com',
      phone: '+971 56 804 1190',
      nationalId: '784-1991-1182736-5',
      bankName: 'ADIB',
      ibanOrAccount: 'AE740500001009988776601',
      maintenanceApprovalLimitMinor: 200000,
      notes: 'Palm Boulevard residential owner.',
      status: 'ACTIVE',
      createdAt: daysAgoIso(31),
    },
    {
      id: 'own_gp_08',
      organizationId: 'org_gulf_prime',
      fullName: 'Vikram Mehta',
      email: 'v.mehta@gulfwealth.com',
      phone: '+971 50 412 8899',
      nationalId: '784-1975-9910293-7',
      bankName: 'HSBC Middle East',
      ibanOrAccount: 'AE620200000012345678901',
      maintenanceApprovalLimitMinor: 400000,
      notes: 'Former portfolio partner — currently inactive.',
      status: 'INACTIVE',
      createdAt: daysAgoIso(30),
    },
    // Skyline Estates (2 owners)
    {
      id: 'own_sl_01',
      organizationId: 'org_skyline',
      fullName: 'Pacific Crest Holdings LLC',
      email: 'ops@pacificcrest.us',
      phone: '+1 415 555 0130',
      nationalId: 'EIN-94-3310291',
      bankName: 'First Republic Commercial',
      ibanOrAccount: 'US64SVBK00001122334455',
      maintenanceApprovalLimitMinor: 250000,
      notes: 'Primary institutional owner for Skyline Heights.',
      status: 'ACTIVE',
      createdAt: daysAgoIso(27),
    },
    {
      id: 'own_sl_02',
      organizationId: 'org_skyline',
      fullName: 'Marcus Chen',
      email: 'marcus.chen@baycapital.com',
      phone: '+1 415 555 0178',
      nationalId: 'CA-DL-8841209',
      bankName: 'Chase Private Client',
      ibanOrAccount: 'US19CHASUS330009988771',
      maintenanceApprovalLimitMinor: 150000,
      notes: 'Owns Penthouse 302.',
      status: 'ACTIVE',
      createdAt: daysAgoIso(25),
    },
  ];

  // =====================================
  // UNIT OWNERSHIPS (always summing to 100%)
  // =====================================
  const ownerships: Ownership[] = [
    // Co-ownership 60/40 on unt_gp_01
    { id: 'osh_gp_01', organizationId: 'org_gulf_prime', unitId: 'unt_gp_01', ownerId: 'own_gp_01', sharePercent: 60, startDate: '2025-01-01' },
    { id: 'osh_gp_02', organizationId: 'org_gulf_prime', unitId: 'unt_gp_01', ownerId: 'own_gp_02', sharePercent: 40, startDate: '2025-01-01' },
    // Additional units for Khalid (own_gp_01)
    { id: 'osh_gp_03', organizationId: 'org_gulf_prime', unitId: 'unt_gp_02', ownerId: 'own_gp_01', sharePercent: 100, startDate: '2025-01-01' },
    { id: 'osh_gp_04', organizationId: 'org_gulf_prime', unitId: 'unt_gp_03', ownerId: 'own_gp_01', sharePercent: 100, startDate: '2025-01-01' },
    // Other Gulf Prime units
    { id: 'osh_gp_05', organizationId: 'org_gulf_prime', unitId: 'unt_gp_04', ownerId: 'own_gp_02', sharePercent: 100, startDate: '2025-01-01' },
    { id: 'osh_gp_06', organizationId: 'org_gulf_prime', unitId: 'unt_gp_05', ownerId: 'own_gp_04', sharePercent: 100, startDate: '2025-01-01' },
    { id: 'osh_gp_07', organizationId: 'org_gulf_prime', unitId: 'unt_gp_07', ownerId: 'own_gp_03', sharePercent: 100, startDate: '2025-01-01' },
    { id: 'osh_gp_08', organizationId: 'org_gulf_prime', unitId: 'unt_gp_08', ownerId: 'own_gp_03', sharePercent: 100, startDate: '2025-01-01' },
    { id: 'osh_gp_09', organizationId: 'org_gulf_prime', unitId: 'unt_gp_09', ownerId: 'own_gp_06', sharePercent: 100, startDate: '2025-01-01' },
    { id: 'osh_gp_10', organizationId: 'org_gulf_prime', unitId: 'unt_gp_10', ownerId: 'own_gp_06', sharePercent: 100, startDate: '2025-01-01' },
    { id: 'osh_gp_11', organizationId: 'org_gulf_prime', unitId: 'unt_gp_12', ownerId: 'own_gp_04', sharePercent: 100, startDate: '2025-01-01' },
    { id: 'osh_gp_12', organizationId: 'org_gulf_prime', unitId: 'unt_gp_17', ownerId: 'own_gp_05', sharePercent: 100, startDate: '2025-01-01' },
    { id: 'osh_gp_13', organizationId: 'org_gulf_prime', unitId: 'unt_gp_19', ownerId: 'own_gp_05', sharePercent: 100, startDate: '2025-01-01' },
    { id: 'osh_gp_14', organizationId: 'org_gulf_prime', unitId: 'unt_gp_21', ownerId: 'own_gp_07', sharePercent: 100, startDate: '2025-01-01' },
    { id: 'osh_gp_15', organizationId: 'org_gulf_prime', unitId: 'unt_gp_13', ownerId: 'own_gp_06', sharePercent: 100, startDate: '2025-01-01' },
    { id: 'osh_gp_16', organizationId: 'org_gulf_prime', unitId: 'unt_gp_16', ownerId: 'own_gp_03', sharePercent: 100, startDate: '2025-01-01' },
    { id: 'osh_gp_17', organizationId: 'org_gulf_prime', unitId: 'unt_gp_20', ownerId: 'own_gp_05', sharePercent: 100, startDate: '2025-01-01' },
    { id: 'osh_gp_18', organizationId: 'org_gulf_prime', unitId: 'unt_gp_22', ownerId: 'own_gp_07', sharePercent: 100, startDate: '2025-01-01' },
    { id: 'osh_gp_19', organizationId: 'org_gulf_prime', unitId: 'unt_gp_23', ownerId: 'own_gp_07', sharePercent: 100, startDate: '2025-01-01' },
    { id: 'osh_gp_20', organizationId: 'org_gulf_prime', unitId: 'unt_gp_24', ownerId: 'own_gp_03', sharePercent: 100, startDate: '2025-01-01' },
    { id: 'osh_gp_21', organizationId: 'org_gulf_prime', unitId: 'unt_gp_11', ownerId: 'own_gp_06', sharePercent: 100, startDate: '2025-01-01' },
    { id: 'osh_gp_22', organizationId: 'org_gulf_prime', unitId: 'unt_gp_15', ownerId: 'own_gp_06', sharePercent: 100, startDate: '2025-01-01' },
    // Skyline
    { id: 'osh_sl_01', organizationId: 'org_skyline', unitId: 'unt_sl_01', ownerId: 'own_sl_01', sharePercent: 100, startDate: '2025-02-01' },
    { id: 'osh_sl_02', organizationId: 'org_skyline', unitId: 'unt_sl_06', ownerId: 'own_sl_02', sharePercent: 100, startDate: '2025-02-01' },
  ];

  // =====================================
  // STEP 2 SEED: TENANTS (15 Gulf Prime + 2 Skyline)
  // =====================================
  const tenants: TenantProfile[] = [
    {
      id: 'ten_gp_01',
      organizationId: 'org_gulf_prime',
      userId: 'usr_gp_tenant',
      fullName: 'Layla Hassan',
      email: 'tenant@gulfprime.ae',
      phone: '+971 56 320 9944',
      nationalId: '784-1992-8834120-3',
      nationality: 'Jordanian',
      emergencyContactName: 'Karim Hassan',
      emergencyContactPhone: '+971 50 442 1190',
      notes: 'Portal account active. Prefers WhatsApp reminders.',
      status: 'ACTIVE',
      createdAt: daysAgoIso(40),
    },
    {
      id: 'ten_gp_02',
      organizationId: 'org_gulf_prime',
      fullName: 'Daniel Mercer',
      email: 'd.mercer@consult.co.uk',
      phone: '+971 58 221 0041',
      nationalId: '784-1985-1102938-1',
      nationality: 'British',
      emergencyContactName: 'Claire Mercer',
      emergencyContactPhone: '+44 7700 900121',
      notes: 'Corporate relocation lease.',
      status: 'ACTIVE',
      createdAt: daysAgoIso(39),
    },
    {
      id: 'ten_gp_03',
      organizationId: 'org_gulf_prime',
      fullName: 'Aisha Al Balushi',
      email: 'aisha.balushi@omanmail.com',
      phone: '+971 50 991 3340',
      nationalId: '784-1994-5520192-2',
      nationality: 'Omani',
      emergencyContactName: 'Salim Al Balushi',
      emergencyContactPhone: '+968 9912 3300',
      notes: '',
      status: 'ACTIVE',
      createdAt: daysAgoIso(37),
    },
    {
      id: 'ten_gp_04',
      organizationId: 'org_gulf_prime',
      fullName: 'Soren Lindqvist',
      email: 'soren@nordictech.se',
      phone: '+971 52 773 8812',
      nationalId: '784-1981-6620194-8',
      nationality: 'Swedish',
      emergencyContactName: 'Astrid Lindqvist',
      emergencyContactPhone: '+46 70 123 4567',
      notes: 'Penthouse tenant with VIP parking.',
      status: 'ACTIVE',
      createdAt: daysAgoIso(36),
    },
    {
      id: 'ten_gp_05',
      organizationId: 'org_gulf_prime',
      fullName: 'Priya Nair',
      email: 'priya.nair@fintech.ae',
      phone: '+971 55 310 7782',
      nationalId: '784-1990-4410293-6',
      nationality: 'Indian',
      emergencyContactName: 'Rohan Nair',
      emergencyContactPhone: '+971 55 310 7783',
      notes: '',
      status: 'ACTIVE',
      createdAt: daysAgoIso(35),
    },
    {
      id: 'ten_gp_06',
      organizationId: 'org_gulf_prime',
      fullName: 'Zaid Al Harbi',
      email: 'zaid.harbi@riyadhgroup.sa',
      phone: '+971 50 662 4190',
      nationalId: '784-1987-3301928-1',
      nationality: 'Saudi',
      emergencyContactName: 'Fahad Al Harbi',
      emergencyContactPhone: '+966 50 551 2200',
      notes: '',
      status: 'ACTIVE',
      createdAt: daysAgoIso(34),
    },
    {
      id: 'ten_gp_07',
      organizationId: 'org_gulf_prime',
      fullName: 'Camille Laurent',
      email: 'camille.laurent@atelier.fr',
      phone: '+971 58 884 1209',
      nationalId: '784-1993-7728190-4',
      nationality: 'French',
      emergencyContactName: 'Marc Laurent',
      emergencyContactPhone: '+33 6 12 34 56 78',
      notes: '',
      status: 'ACTIVE',
      createdAt: daysAgoIso(32),
    },
    {
      id: 'ten_gp_08',
      organizationId: 'org_gulf_prime',
      fullName: 'Bilal Qureshi',
      email: 'bilal.qureshi@horizon.pk',
      phone: '+971 56 440 2291',
      nationalId: '784-1984-2201938-9',
      nationality: 'Pakistani',
      emergencyContactName: 'Sana Qureshi',
      emergencyContactPhone: '+971 56 440 2292',
      notes: '',
      status: 'ACTIVE',
      createdAt: daysAgoIso(30),
    },
    {
      id: 'ten_gp_09',
      organizationId: 'org_gulf_prime',
      fullName: 'Nour El Din Mansour',
      email: 'nour.mansour@cairoventures.eg',
      phone: '+971 50 119 8832',
      nationalId: '784-1989-5591023-2',
      nationality: 'Egyptian',
      emergencyContactName: 'Tarek Mansour',
      emergencyContactPhone: '+20 100 123 4567',
      notes: '',
      status: 'ACTIVE',
      createdAt: daysAgoIso(29),
    },
    {
      id: 'ten_gp_10',
      organizationId: 'org_gulf_prime',
      fullName: 'Verve Specialty Coffee LLC',
      email: 'accounts@vervecoffee.ae',
      phone: '+971 4 221 9080',
      nationalId: 'TL-882910-DXB',
      nationality: 'UAE',
      emergencyContactName: 'Samir Haddad',
      emergencyContactPhone: '+971 50 881 2201',
      notes: 'Ground floor retail shop tenant.',
      status: 'ACTIVE',
      createdAt: daysAgoIso(27),
    },
    {
      id: 'ten_gp_11',
      organizationId: 'org_gulf_prime',
      fullName: 'Meridian Legal Advisors',
      email: 'admin@meridianlegal.ae',
      phone: '+971 4 449 3100',
      nationalId: 'TL-771029-DXB',
      nationality: 'UAE',
      emergencyContactName: 'Nadia Salameh',
      emergencyContactPhone: '+971 52 102 3300',
      notes: 'Mezzanine office M-101.',
      status: 'ACTIVE',
      createdAt: daysAgoIso(26),
    },
    {
      id: 'ten_gp_12',
      organizationId: 'org_gulf_prime',
      fullName: 'Crestline Advisory',
      email: 'finance@crestline.ae',
      phone: '+971 4 310 5520',
      nationalId: 'TL-661920-DXB',
      nationality: 'UAE',
      emergencyContactName: 'Omar Bakr',
      emergencyContactPhone: '+971 55 612 9088',
      notes: 'Mezzanine office M-102.',
      status: 'ACTIVE',
      createdAt: daysAgoIso(24),
    },
    {
      id: 'ten_gp_13',
      organizationId: 'org_gulf_prime',
      fullName: 'Hannah Park',
      email: 'hannah.park@seoulstudio.kr',
      phone: '+971 58 102 4490',
      nationalId: '784-1995-9918273-5',
      nationality: 'South Korean',
      emergencyContactName: 'Minho Park',
      emergencyContactPhone: '+82 10 2233 4455',
      notes: '',
      status: 'ACTIVE',
      createdAt: daysAgoIso(22),
    },
    {
      id: 'ten_gp_14',
      organizationId: 'org_gulf_prime',
      fullName: 'Matteo Rossi',
      email: 'matteo.rossi@milandesign.it',
      phone: '+971 52 904 1122',
      nationalId: '784-1986-3391029-1',
      nationality: 'Italian',
      emergencyContactName: 'Elena Rossi',
      emergencyContactPhone: '+39 347 123 4567',
      notes: 'Previous lease expired; evaluating renewal.',
      status: 'FORMER',
      createdAt: daysAgoIso(21),
    },
    {
      id: 'ten_gp_15',
      organizationId: 'org_gulf_prime',
      fullName: 'Lina Al Khateeb',
      email: 'lina.khateeb@levant.jo',
      phone: '+971 50 331 9044',
      nationalId: '784-1991-7712039-3',
      nationality: 'Jordanian',
      emergencyContactName: 'Maya Al Khateeb',
      emergencyContactPhone: '+971 50 331 9045',
      notes: 'Pending move-in for Unit 202.',
      status: 'ACTIVE',
      createdAt: daysAgoIso(19),
    },
    // Skyline Estates (2 tenants)
    {
      id: 'ten_sl_01',
      organizationId: 'org_skyline',
      fullName: 'Jordan Blake',
      email: 'jordan.blake@gmail.com',
      phone: '+1 415 555 0144',
      nationalId: 'CA-DL-5510293',
      nationality: 'American',
      emergencyContactName: 'Taylor Blake',
      emergencyContactPhone: '+1 415 555 0145',
      notes: 'Unit 101 lease active.',
      status: 'ACTIVE',
      createdAt: daysAgoIso(23),
    },
    {
      id: 'ten_sl_02',
      organizationId: 'org_skyline',
      fullName: 'Sofia Alvarez',
      email: 'sofia.alvarez@sfdesign.io',
      phone: '+1 415 555 0199',
      nationalId: 'CA-DL-7720194',
      nationality: 'American',
      emergencyContactName: 'Diego Alvarez',
      emergencyContactPhone: '+1 415 555 0198',
      notes: 'Draft lease for Penthouse 302.',
      status: 'ACTIVE',
      createdAt: daysAgoIso(10),
    },
  ];

  // =====================================
  // STEP 2 SEED: VENDORS (3 Gulf Prime)
  // =====================================
  const vendors: VendorProfile[] = [
    {
      id: 'vnd_gp_01',
      organizationId: 'org_gulf_prime',
      userId: 'usr_gp_vendor',
      companyName: 'Apex MEP Services',
      contactName: 'Rashid Al Mulla',
      email: 'vendor@gulfprime.ae',
      phone: '+971 4 388 7700',
      trades: ['PLUMBING', 'ELECTRICAL', 'HVAC'],
      serviceAreaBuildingIds: ['bld_gp_marina', 'bld_gp_palm'],
      hourlyRateMinor: 18500,
      rating: 4.8,
      ratingAvg: 4.8,
      completedJobs: 0,
      status: 'ACTIVE',
      createdAt: daysAgoIso(40),
    },
    {
      id: 'vnd_gp_02',
      organizationId: 'org_gulf_prime',
      companyName: 'Oasis Cool & Appliances',
      contactName: 'Imran Siddiqui',
      email: 'dispatch@oasiscool.ae',
      phone: '+971 4 299 4410',
      trades: ['HVAC', 'APPLIANCE'],
      serviceAreaBuildingIds: ['bld_gp_marina', 'bld_gp_creek', 'bld_gp_palm'],
      hourlyRateMinor: 16000,
      rating: 4.6,
      ratingAvg: 4.6,
      completedJobs: 0,
      status: 'ACTIVE',
      createdAt: daysAgoIso(34),
    },
    {
      id: 'vnd_gp_03',
      organizationId: 'org_gulf_prime',
      companyName: 'CleanSphere Facility Care',
      contactName: 'Maria Santos',
      email: 'care@cleansphere.ae',
      phone: '+971 4 511 9022',
      trades: ['CLEANING', 'PEST'],
      serviceAreaBuildingIds: ['bld_gp_creek', 'bld_gp_palm'],
      hourlyRateMinor: 11000,
      rating: 4.9,
      ratingAvg: 4.9,
      completedJobs: 0,
      status: 'ACTIVE',
      createdAt: daysAgoIso(28),
    },
    {
      id: 'vnd_sl_01',
      organizationId: 'org_skyline',
      companyName: 'Bay Area Building Works',
      contactName: 'Devon Brooks',
      email: 'dispatch@bayareaworks.com',
      phone: '+1 415 555 0182',
      trades: ['PLUMBING', 'ELECTRICAL', 'HVAC'],
      serviceAreaBuildingIds: ['bld_sl_heights'],
      hourlyRateMinor: 12500,
      rating: 4.7,
      ratingAvg: 4.7,
      completedJobs: 0,
      status: 'ACTIVE',
      createdAt: daysAgoIso(22),
    },
  ];

  // =====================================
  // STEP 2 SEED: LEASES + INVOICES
  // Gulf Prime: 15 ACTIVE + 2 EXPIRING (within 45d) + 1 EXPIRED + 1 TERMINATED + 1 DRAFT
  // Skyline: 1 ACTIVE + 1 DRAFT
  // =====================================
  const leases: Lease[] = [];
  const invoices: Invoice[] = [];
  const seqCounters = new Map<string, number>();

  const nextSeedInvNum = (orgId: string, year: number): string => {
    const key = `${orgId}:${year}`;
    const next = (seqCounters.get(key) ?? 0) + 1;
    seqCounters.set(key, next);
    return `INV-${year}-${String(next).padStart(6, '0')}`;
  };

  const addSeedLease = (params: {
    id: string;
    orgId: string;
    unitId: string;
    tenantId: string;
    startDate: string;
    endDate: string;
    rentMinor: number;
    frequency: LeaseFrequency;
    dueDay: number;
    depositMinor: number;
    graceDays: number;
    status: LeaseStatus;
    autoRenew: boolean;
    createdBy: string;
    terminationDate?: string;
    terminationReason?: string;
    notes?: string;
    generateInvoices: boolean;
  }) => {
    const lease: Lease = {
      id: params.id,
      organizationId: params.orgId,
      unitId: params.unitId,
      tenantId: params.tenantId,
      startDate: params.startDate,
      endDate: params.endDate,
      rentAmountMinor: params.rentMinor,
      frequency: params.frequency,
      dueDay: params.dueDay,
      securityDepositMinor: params.depositMinor,
      gracePeriodDays: params.graceDays,
      status: params.status,
      autoRenew: params.autoRenew,
      terminationDate: params.terminationDate,
      terminationReason: params.terminationReason,
      notes: params.notes ?? '',
      createdBy: params.createdBy,
      createdAt: `${params.startDate}T09:00:00.000Z`,
    };
    leases.push(lease);

    if (!params.generateInvoices) return;

    // Security deposit invoice due on start date
    const depYear = Number(params.startDate.slice(0, 4));
    const depBaseStatus: Invoice['status'] = params.status === 'TERMINATED' ? 'ISSUED' : 'ISSUED';
    invoices.push({
      id: `inv_${params.id}_dep`,
      organizationId: params.orgId,
      leaseId: params.id,
      unitId: params.unitId,
      tenantId: params.tenantId,
      number: nextSeedInvNum(params.orgId, depYear),
      type: 'DEPOSIT',
      periodStart: params.startDate,
      periodEnd: params.startDate,
      amountMinor: params.depositMinor,
      paidMinor: 0,
      balanceMinor: params.depositMinor,
      dueDate: params.startDate,
      status: deriveInvoiceStatus(
        {
          status: depBaseStatus,
          amountMinor: params.depositMinor,
          paidMinor: 0,
          dueDate: params.startDate,
        },
        today,
        params.graceDays
      ),
      idempotencyKey: `lease_${params.id}_deposit`,
      createdAt: `${params.startDate}T09:00:00.000Z`,
    });

    const schedule = generateLeaseInvoiceSchedule({
      leaseId: params.id,
      startDate: params.startDate,
      endDate: params.endDate,
      rentAmountMinor: params.rentMinor,
      frequency: params.frequency,
      dueDay: params.dueDay,
    });

    for (const item of schedule) {
      const invYear = Number(item.dueDate.slice(0, 4));
      const isVoidedByTerm =
        params.status === 'TERMINATED' &&
        Boolean(params.terminationDate) &&
        item.periodStart > params.terminationDate!;
      const invStatus = deriveInvoiceStatus(
        {
          status: isVoidedByTerm ? 'VOID' : 'ISSUED',
          amountMinor: item.amountMinor,
          paidMinor: 0,
          dueDate: item.dueDate,
        },
        today,
        params.graceDays
      );

      invoices.push({
        id: `inv_${params.id}_${item.periodStart}`,
        organizationId: params.orgId,
        leaseId: params.id,
        unitId: params.unitId,
        tenantId: params.tenantId,
        number: nextSeedInvNum(params.orgId, invYear),
        type: 'RENT',
        periodStart: item.periodStart,
        periodEnd: item.periodEnd,
        amountMinor: item.amountMinor,
        paidMinor: 0,
        balanceMinor: invStatus === 'VOID' ? 0 : item.amountMinor,
        dueDate: item.dueDate,
        status: invStatus,
        idempotencyKey: item.idempotencyKey,
        createdAt: `${params.startDate}T09:00:00.000Z`,
      });
    }
  };

  // Helper relative dates from today
  const mAgo = (months: number): string => addMonthsIso(today, -months);
  const mAhead = (months: number): string => addMonthsIso(today, months);
  const dAhead = (days: number): string => addDaysIso(today, days);
  const dAgo = (days: number): string => addDaysIso(today, -days);

  // 15 ACTIVE leases in Gulf Prime Realty
  addSeedLease({
    id: 'lse_gp_01',
    orgId: 'org_gulf_prime',
    unitId: 'unt_gp_01',
    tenantId: 'ten_gp_01',
    startDate: mAgo(3),
    endDate: mAhead(9),
    rentMinor: 650000,
    frequency: 'MONTHLY',
    dueDay: 1,
    depositMinor: 650000,
    graceDays: 5,
    status: 'ACTIVE',
    autoRenew: true,
    createdBy: 'usr_gp_admin',
    notes: 'Layla Hassan Studio 101 lease.',
    generateInvoices: true,
  });

  addSeedLease({
    id: 'lse_gp_02',
    orgId: 'org_gulf_prime',
    unitId: 'unt_gp_03',
    tenantId: 'ten_gp_02',
    startDate: mAgo(4),
    endDate: mAhead(8),
    rentMinor: 1250000,
    frequency: 'MONTHLY',
    dueDay: 5,
    depositMinor: 1250000,
    graceDays: 5,
    status: 'ACTIVE',
    autoRenew: false,
    createdBy: 'usr_gp_mgr_1',
    generateInvoices: true,
  });

  addSeedLease({
    id: 'lse_gp_03',
    orgId: 'org_gulf_prime',
    unitId: 'unt_gp_05',
    tenantId: 'ten_gp_03',
    startDate: mAgo(2),
    endDate: mAhead(10),
    rentMinor: 2820000,
    frequency: 'QUARTERLY',
    dueDay: 1,
    depositMinor: 940000,
    graceDays: 7,
    status: 'ACTIVE',
    autoRenew: true,
    createdBy: 'usr_gp_mgr_1',
    generateInvoices: true,
  });

  addSeedLease({
    id: 'lse_gp_04',
    orgId: 'org_gulf_prime',
    unitId: 'unt_gp_07',
    tenantId: 'ten_gp_04',
    startDate: mAgo(5),
    endDate: mAhead(7),
    rentMinor: 3200000,
    frequency: 'MONTHLY',
    dueDay: 1,
    depositMinor: 6400000,
    graceDays: 5,
    status: 'ACTIVE',
    autoRenew: true,
    createdBy: 'usr_gp_admin',
    generateInvoices: true,
  });

  addSeedLease({
    id: 'lse_gp_05',
    orgId: 'org_gulf_prime',
    unitId: 'unt_gp_08',
    tenantId: 'ten_gp_05',
    startDate: mAgo(1),
    endDate: mAhead(11),
    rentMinor: 2850000,
    frequency: 'MONTHLY',
    dueDay: 10,
    depositMinor: 2850000,
    graceDays: 5,
    status: 'ACTIVE',
    autoRenew: false,
    createdBy: 'usr_gp_mgr_1',
    generateInvoices: true,
  });

  addSeedLease({
    id: 'lse_gp_06',
    orgId: 'org_gulf_prime',
    unitId: 'unt_gp_09',
    tenantId: 'ten_gp_06',
    startDate: mAgo(4),
    endDate: mAhead(8),
    rentMinor: 580000,
    frequency: 'MONTHLY',
    dueDay: 1,
    depositMinor: 580000,
    graceDays: 5,
    status: 'ACTIVE',
    autoRenew: false,
    createdBy: 'usr_gp_mgr_2',
    generateInvoices: true,
  });

  addSeedLease({
    id: 'lse_gp_07',
    orgId: 'org_gulf_prime',
    unitId: 'unt_gp_10',
    tenantId: 'ten_gp_07',
    startDate: mAgo(3),
    endDate: mAhead(9),
    rentMinor: 820000,
    frequency: 'MONTHLY',
    dueDay: 15,
    depositMinor: 820000,
    graceDays: 5,
    status: 'ACTIVE',
    autoRenew: true,
    createdBy: 'usr_gp_mgr_2',
    generateInvoices: true,
  });

  addSeedLease({
    id: 'lse_gp_08',
    orgId: 'org_gulf_prime',
    unitId: 'unt_gp_12',
    tenantId: 'ten_gp_08',
    startDate: mAgo(6),
    endDate: mAhead(6),
    rentMinor: 3570000,
    frequency: 'QUARTERLY',
    dueDay: 1,
    depositMinor: 1190000,
    graceDays: 7,
    status: 'ACTIVE',
    autoRenew: false,
    createdBy: 'usr_gp_mgr_2',
    generateInvoices: true,
  });

  addSeedLease({
    id: 'lse_gp_09',
    orgId: 'org_gulf_prime',
    unitId: 'unt_gp_13',
    tenantId: 'ten_gp_09',
    startDate: mAgo(2),
    endDate: mAhead(10),
    rentMinor: 1160000,
    frequency: 'MONTHLY',
    dueDay: 1,
    depositMinor: 1160000,
    graceDays: 5,
    status: 'ACTIVE',
    autoRenew: false,
    createdBy: 'usr_gp_mgr_2',
    generateInvoices: true,
  });

  addSeedLease({
    id: 'lse_gp_10',
    orgId: 'org_gulf_prime',
    unitId: 'unt_gp_16',
    tenantId: 'ten_gp_04',
    startDate: mAgo(1),
    endDate: mAhead(11),
    rentMinor: 2400000,
    frequency: 'MONTHLY',
    dueDay: 5,
    depositMinor: 2400000,
    graceDays: 5,
    status: 'ACTIVE',
    autoRenew: false,
    createdBy: 'usr_gp_mgr_2',
    generateInvoices: true,
  });

  addSeedLease({
    id: 'lse_gp_11',
    orgId: 'org_gulf_prime',
    unitId: 'unt_gp_17',
    tenantId: 'ten_gp_10',
    startDate: mAgo(5),
    endDate: mAhead(7),
    rentMinor: 4350000,
    frequency: 'QUARTERLY',
    dueDay: 1,
    depositMinor: 2900000,
    graceDays: 7,
    status: 'ACTIVE',
    autoRenew: true,
    createdBy: 'usr_gp_mgr_1',
    generateInvoices: true,
  });

  addSeedLease({
    id: 'lse_gp_12',
    orgId: 'org_gulf_prime',
    unitId: 'unt_gp_19',
    tenantId: 'ten_gp_11',
    startDate: mAgo(4),
    endDate: mAhead(8),
    rentMinor: 1080000,
    frequency: 'MONTHLY',
    dueDay: 1,
    depositMinor: 2160000,
    graceDays: 5,
    status: 'ACTIVE',
    autoRenew: false,
    createdBy: 'usr_gp_mgr_1',
    generateInvoices: true,
  });

  addSeedLease({
    id: 'lse_gp_13',
    orgId: 'org_gulf_prime',
    unitId: 'unt_gp_20',
    tenantId: 'ten_gp_12',
    startDate: mAgo(2),
    endDate: mAhead(10),
    rentMinor: 14640000,
    frequency: 'YEARLY',
    dueDay: 1,
    depositMinor: 1220000,
    graceDays: 10,
    status: 'ACTIVE',
    autoRenew: true,
    createdBy: 'usr_gp_admin',
    generateInvoices: true,
  });

  addSeedLease({
    id: 'lse_gp_14',
    orgId: 'org_gulf_prime',
    unitId: 'unt_gp_21',
    tenantId: 'ten_gp_13',
    startDate: mAgo(3),
    endDate: mAhead(9),
    rentMinor: 960000,
    frequency: 'MONTHLY',
    dueDay: 1,
    depositMinor: 960000,
    graceDays: 5,
    status: 'ACTIVE',
    autoRenew: false,
    createdBy: 'usr_gp_mgr_1',
    generateInvoices: true,
  });

  addSeedLease({
    id: 'lse_gp_15',
    orgId: 'org_gulf_prime',
    unitId: 'unt_gp_22',
    tenantId: 'ten_gp_02',
    startDate: mAgo(1),
    endDate: mAhead(11),
    rentMinor: 1380000,
    frequency: 'MONTHLY',
    dueDay: 1,
    depositMinor: 1380000,
    graceDays: 5,
    status: 'ACTIVE',
    autoRenew: false,
    createdBy: 'usr_gp_mgr_1',
    generateInvoices: true,
  });

  // 2 EXPIRING leases within 45 days
  addSeedLease({
    id: 'lse_gp_16',
    orgId: 'org_gulf_prime',
    unitId: 'unt_gp_23',
    tenantId: 'ten_gp_05',
    startDate: addDaysIso(dAhead(25), -364),
    endDate: dAhead(25),
    rentMinor: 1410000,
    frequency: 'MONTHLY',
    dueDay: 1,
    depositMinor: 1410000,
    graceDays: 5,
    status: 'EXPIRING',
    autoRenew: true,
    createdBy: 'usr_gp_mgr_1',
    notes: 'Expires in 25 days; auto-renew enabled.',
    generateInvoices: true,
  });

  addSeedLease({
    id: 'lse_gp_17',
    orgId: 'org_gulf_prime',
    unitId: 'unt_gp_24',
    tenantId: 'ten_gp_06',
    startDate: addDaysIso(dAhead(40), -364),
    endDate: dAhead(40),
    rentMinor: 2650000,
    frequency: 'MONTHLY',
    dueDay: 1,
    depositMinor: 2650000,
    graceDays: 5,
    status: 'EXPIRING',
    autoRenew: false,
    createdBy: 'usr_gp_mgr_1',
    notes: 'Expires in 40 days; manual renewal review pending.',
    generateInvoices: true,
  });

  // 1 EXPIRED historical lease (on vacant unit unt_gp_11)
  addSeedLease({
    id: 'lse_gp_18',
    orgId: 'org_gulf_prime',
    unitId: 'unt_gp_11',
    tenantId: 'ten_gp_14',
    startDate: mAgo(14),
    endDate: dAgo(15),
    rentMinor: 1140000,
    frequency: 'MONTHLY',
    dueDay: 1,
    depositMinor: 1140000,
    graceDays: 5,
    status: 'EXPIRED',
    autoRenew: false,
    createdBy: 'usr_gp_mgr_2',
    notes: 'Completed 12-month term.',
    generateInvoices: true,
  });

  // 1 TERMINATED lease (on vacant unit unt_gp_15)
  addSeedLease({
    id: 'lse_gp_19',
    orgId: 'org_gulf_prime',
    unitId: 'unt_gp_15',
    tenantId: 'ten_gp_08',
    startDate: mAgo(6),
    endDate: mAhead(6),
    rentMinor: 1590000,
    frequency: 'MONTHLY',
    dueDay: 1,
    depositMinor: 1590000,
    graceDays: 5,
    status: 'TERMINATED',
    autoRenew: false,
    terminationDate: dAgo(10),
    terminationReason: 'Tenant relocated to Abu Dhabi office.',
    createdBy: 'usr_gp_mgr_2',
    generateInvoices: true,
  });

  // 1 DRAFT lease (on reserved unit unt_gp_04)
  addSeedLease({
    id: 'lse_gp_20',
    orgId: 'org_gulf_prime',
    unitId: 'unt_gp_04',
    tenantId: 'ten_gp_15',
    startDate: dAhead(7),
    endDate: addDaysIso(dAhead(7), 364),
    rentMinor: 1320000,
    frequency: 'MONTHLY',
    dueDay: 1,
    depositMinor: 1320000,
    graceDays: 5,
    status: 'DRAFT',
    autoRenew: false,
    createdBy: 'usr_gp_mgr_1',
    notes: 'Awaiting tenant signature before activation.',
    generateInvoices: false,
  });

  // Skyline Estates: 2 leases (1 ACTIVE + 1 DRAFT)
  addSeedLease({
    id: 'lse_sl_01',
    orgId: 'org_skyline',
    unitId: 'unt_sl_01',
    tenantId: 'ten_sl_01',
    startDate: mAgo(3),
    endDate: mAhead(9),
    rentMinor: 240000,
    frequency: 'MONTHLY',
    dueDay: 1,
    depositMinor: 240000,
    graceDays: 5,
    status: 'ACTIVE',
    autoRenew: true,
    createdBy: 'usr_sl_admin',
    generateInvoices: true,
  });

  addSeedLease({
    id: 'lse_sl_02',
    orgId: 'org_skyline',
    unitId: 'unt_sl_06',
    tenantId: 'ten_sl_02',
    startDate: dAhead(14),
    endDate: addDaysIso(dAhead(14), 364),
    rentMinor: 680000,
    frequency: 'MONTHLY',
    dueDay: 1,
    depositMinor: 680000,
    graceDays: 5,
    status: 'DRAFT',
    autoRenew: false,
    createdBy: 'usr_sl_admin',
    generateInvoices: false,
  });

  const invoiceSequences: InvoiceSequence[] = [];
  for (const [key, lastNumber] of seqCounters.entries()) {
    const [organizationId, yr] = key.split(':');
    invoiceSequences.push({ organizationId, year: Number(yr), lastNumber });
  }

  const contractSummaryText =
    'RentFlow Residential Tenancy Contract Summary - Unit 101 Marina One Tower (Layla Hassan)';
  const contractBytes = new TextEncoder().encode(contractSummaryText);
  let contractBinary = '';
  for (let i = 0; i < contractBytes.length; i += 1) {
    contractBinary += String.fromCharCode(contractBytes[i]);
  }
  const sampleContractDataUrl = 'data:text/plain;charset=utf-8;base64,' + btoa(contractBinary);

  const documents: Document[] = [
    {
      id: 'doc_gp_01',
      organizationId: 'org_gulf_prime',
      entityType: 'LEASE',
      entityId: 'lse_gp_01',
      name: 'Ejari_Tenancy_Contract_101.txt',
      mimeType: 'text/plain',
      sizeBytes: contractBytes.length,
      dataUrl: sampleContractDataUrl,
      uploadedBy: 'usr_gp_admin',
      createdAt: daysAgoIso(30),
    },
    {
      id: 'doc_gp_02',
      organizationId: 'org_gulf_prime',
      entityType: 'OWNER',
      entityId: 'own_gp_01',
      name: 'Title_Deed_Marina_One_101.txt',
      mimeType: 'text/plain',
      sizeBytes: contractBytes.length,
      dataUrl: sampleContractDataUrl,
      uploadedBy: 'usr_gp_admin',
      createdAt: daysAgoIso(28),
    },
  ];

  const notificationPreferences: NotificationPreference[] = [
    {
      id: 'npf_gp_ten_01',
      organizationId: 'org_gulf_prime',
      userId: 'usr_gp_tenant',
      profileType: 'TENANT',
      profileId: 'ten_gp_01',
      channels: { email: true, whatsapp: true, sms: false, inApp: true },
      language: 'en',
      quietHoursStart: '22:00',
      quietHoursEnd: '08:00',
    },
    {
      id: 'npf_gp_own_01',
      organizationId: 'org_gulf_prime',
      userId: 'usr_gp_owner',
      profileType: 'OWNER',
      profileId: 'own_gp_01',
      channels: { email: true, whatsapp: false, sms: false, inApp: true },
      language: 'en',
      quietHoursStart: '21:00',
      quietHoursEnd: '08:00',
    },
  ];

  const notifications: Notification[] = [
    {
      id: 'ntf_seed_1',
      organizationId: 'org_gulf_prime',
      userId: 'usr_gp_admin',
      title: 'Lease expiring within 30 days',
      body: 'Palm Boulevard Plaza Unit 401 lease expires in 25 days.',
      link: '/leases/lse_gp_16',
      read: false,
      dedupeKey: 'seed_expiring_16',
      createdAt: daysAgoIso(1),
    },
    {
      id: 'ntf_seed_2',
      organizationId: 'org_gulf_prime',
      userId: 'usr_gp_mgr_1',
      title: 'Lease expiring within 45 days',
      body: 'Palm Boulevard Plaza Unit 402 lease expires in 40 days.',
      link: '/leases/lse_gp_17',
      read: false,
      dedupeKey: 'seed_expiring_17',
      createdAt: daysAgoIso(1),
    },
    {
      id: 'ntf_seed_3',
      organizationId: 'org_gulf_prime',
      userId: 'usr_gp_tenant',
      title: 'Lease active for Unit 101',
      body: 'Welcome to Marina One Tower. Your invoice schedule is ready in your portal.',
      link: '/portal',
      read: false,
      dedupeKey: 'seed_tenant_welcome',
      createdAt: daysAgoIso(3),
    },
    {
      id: 'ntf_seed_4',
      organizationId: 'org_gulf_prime',
      userId: 'usr_gp_owner',
      title: 'Co-ownership recorded',
      body: 'Your 60% ownership share on Marina One Tower Unit 101 is active.',
      link: '/portal',
      read: false,
      dedupeKey: 'seed_owner_share',
      createdAt: daysAgoIso(5),
    },
  ];

  const auditLogs: AuditLog[] = [
    {
      id: 'aud_seed_1',
      organizationId: 'org_gulf_prime',
      actorId: 'usr_gp_admin',
      action: 'CREATE',
      entity: 'BUILDING',
      entityId: 'bld_gp_marina',
      before: null,
      after: { name: 'Marina One Tower', city: 'Dubai' },
      createdAt: daysAgoIso(42),
    },
    {
      id: 'aud_seed_2',
      organizationId: 'org_gulf_prime',
      actorId: 'usr_gp_admin',
      action: 'CREATE',
      entity: 'OWNERSHIP',
      entityId: 'unt_gp_01',
      before: null,
      after: { unitId: 'unt_gp_01', shares: [{ ownerId: 'own_gp_01', sharePercent: 60 }, { ownerId: 'own_gp_02', sharePercent: 40 }] },
      createdAt: daysAgoIso(35),
    },
    {
      id: 'aud_seed_3',
      organizationId: 'org_gulf_prime',
      actorId: 'usr_gp_admin',
      action: 'ACTIVATE',
      entity: 'LEASE',
      entityId: 'lse_gp_01',
      before: { status: 'DRAFT' },
      after: { status: 'ACTIVE', unitId: 'unt_gp_01', tenantId: 'ten_gp_01' },
      createdAt: daysAgoIso(30),
    },
    {
      id: 'aud_seed_4',
      organizationId: 'org_skyline',
      actorId: 'usr_sl_admin',
      action: 'ACTIVATE',
      entity: 'LEASE',
      entityId: 'lse_sl_01',
      before: { status: 'DRAFT' },
      after: { status: 'ACTIVE', unitId: 'unt_sl_01', tenantId: 'ten_sl_01' },
      createdAt: daysAgoIso(22),
    },
  ];

  const domainEvents: DomainEvent[] = [
    {
      id: 'evt_seed_1',
      organizationId: 'org_gulf_prime',
      type: 'building.created',
      createdAt: daysAgoIso(42),
      payload: {
        eventId: 'evt_seed_1',
        organizationId: 'org_gulf_prime',
        entityId: 'bld_gp_marina',
        actorId: 'usr_gp_admin',
        timestamp: daysAgoIso(42),
        data: { name: 'Marina One Tower', city: 'Dubai' },
      },
    },
    {
      id: 'evt_seed_2',
      organizationId: 'org_gulf_prime',
      type: 'ownership.changed',
      createdAt: daysAgoIso(35),
      payload: {
        eventId: 'evt_seed_2',
        organizationId: 'org_gulf_prime',
        entityId: 'unt_gp_01',
        actorId: 'usr_gp_admin',
        timestamp: daysAgoIso(35),
        data: { unitId: 'unt_gp_01', shares: [{ ownerId: 'own_gp_01', sharePercent: 60 }, { ownerId: 'own_gp_02', sharePercent: 40 }] },
      },
    },
    {
      id: 'evt_seed_3',
      organizationId: 'org_gulf_prime',
      type: 'lease.activated',
      createdAt: daysAgoIso(30),
      payload: {
        eventId: 'evt_seed_3',
        organizationId: 'org_gulf_prime',
        entityId: 'lse_gp_01',
        actorId: 'usr_gp_admin',
        timestamp: daysAgoIso(30),
        data: { unitId: 'unt_gp_01', tenantId: 'ten_gp_01', rentAmountMinor: 650000 },
      },
    },
    {
      id: 'evt_seed_4',
      organizationId: 'org_skyline',
      type: 'lease.activated',
      createdAt: daysAgoIso(22),
      payload: {
        eventId: 'evt_seed_4',
        organizationId: 'org_skyline',
        entityId: 'lse_sl_01',
        actorId: 'usr_sl_admin',
        timestamp: daysAgoIso(22),
        data: { unitId: 'unt_sl_01', tenantId: 'ten_sl_01', rentAmountMinor: 240000 },
      },
    },
  ];

  return {
    version: 6,
    organizations,
    users,
    buildings,
    floors,
    units,
    customFields,
    invites: [],
    passwordResets: [],
    auditLogs,
    domainEvents,
    tenants,
    owners,
    vendors,
    ownerships,
    leases,
    invoices,
    invoiceSequences,
    documents,
    notificationPreferences,
    notifications,
    schedulerJobRuns: [],
    payments: [],
    cheques: [],
    receipts: [],
    receiptSequences: [],
    ledgerEntries: [],
    gatewaySessions: [],
    processedWebhooks: [],
    maintenanceTickets: [],
    ticketSequences: [],
    ticketEvents: [],
    ticketComments: [],
    approvalRequests: [],
    vendorJobs: [],
    recurringTasks: [],
    accountingPeriods: [],
    ownerStatements: [],
    ownerAdjustments: [],
    payouts: [],
    depositSettlements: [],
    integrityCheckRuns: [],
    aiSettings: [],
    aiCallLogs: [],
    aiFeedbacks: [],
    extractionJobs: [],
    messageDrafts: [],
    messageLogs: [],
    assistantConversations: [],
    assistantMessages: [],
    insights: [],
  };
}

const SAMPLE_PROOF_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function recordSeedGatewayCardPayment(params: {
  organization: Organization;
  invoice: Invoice;
  actorId: string;
  amountMinor: number;
  receivedDate: string;
  graceDays: number;
  cardLast4: string;
}): void {
  const { organization, invoice, actorId, amountMinor, receivedDate, graceDays, cardLast4 } =
    params;
  const orgId = organization.id;
  const today = todayIsoDate();
  const receivedIso = `${receivedDate}T11:30:00.000Z`;
  const sessionId = generateId('gws');
  const gatewayRef = `mp_seed_${generateToken('pay').slice(-8)}`;

  gatewaySessionRepository.create(
    {
      id: sessionId,
      organizationId: orgId,
      invoiceId: invoice.id,
      amountMinor,
      method: 'CARD',
      status: 'COMPLETED',
      expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
      createdBy: actorId,
      createdAt: receivedIso,
    },
    orgId
  );

  const payment = paymentRepository.create(
    {
      id: generateId('pay'),
      organizationId: orgId,
      invoiceId: invoice.id,
      leaseId: invoice.leaseId,
      tenantId: invoice.tenantId,
      unitId: invoice.unitId,
      amountMinor,
      method: 'CARD',
      status: 'SUCCEEDED',
      source: 'GATEWAY',
      gatewaySessionId: sessionId,
      gatewayRef,
      reference: `CARD-${cardLast4}`,
      receivedAt: receivedIso,
      recordedBy: actorId,
      refundedMinor: 0,
      idempotencyKey: `gateway_ok_${sessionId}`,
    },
    orgId
  );

  const nextPaidMinor = invoice.paidMinor + amountMinor;
  const nextBalanceMinor = computeBalanceMinor(invoice.amountMinor, nextPaidMinor);
  const nextStatus = deriveInvoiceStatus(
    {
      status: invoice.status,
      amountMinor: invoice.amountMinor,
      paidMinor: nextPaidMinor,
      dueDate: invoice.dueDate,
    },
    today,
    graceDays
  );

  invoiceRepository.update(
    invoice.id,
    {
      paidMinor: nextPaidMinor,
      balanceMinor: nextBalanceMinor,
      status: nextStatus,
    },
    orgId
  );

  ledgerService.postPaymentSucceeded(payment, invoice, organization);

  const receipt = receiptRepository.create(
    {
      id: generateId('rec'),
      organizationId: orgId,
      paymentId: payment.id,
      invoiceId: invoice.id,
      number: receiptRepository.nextReceiptNumber(Number(receivedDate.slice(0, 4)), orgId),
      amountMinor,
      balanceAfterMinor: nextBalanceMinor,
      issuedAt: receivedIso,
    },
    orgId
  );

  auditService.record({
    organizationId: orgId,
    actorId,
    action: 'PAYMENT',
    entity: 'PAYMENT',
    entityId: payment.id,
    before: { invoiceNumber: invoice.number, balanceMinor: invoice.balanceMinor },
    after: {
      amountMinor,
      method: 'CARD',
      receiptNumber: receipt.number,
      invoiceStatus: nextStatus,
    },
  });

  eventBus.emit('payment.succeeded', {
    organizationId: orgId,
    entityId: payment.id,
    actorId,
    data: {
      invoiceId: invoice.id,
      invoiceNumber: invoice.number,
      amountMinor,
      method: 'CARD',
      source: 'GATEWAY',
      gatewayRef,
    },
  });
}

function applyStep3SeedTransactions(baseDb: RentFlowDatabase): RentFlowDatabase {
  const prevScope = getActiveTenantOrganizationId();
  setActiveTenantOrganizationId('platform');
  try {
    writeDatabase(baseDb);

    const gpOrg = baseDb.organizations.find((o) => o.id === 'org_gulf_prime')!;
    const slOrg = baseDb.organizations.find((o) => o.id === 'org_skyline')!;
    const gpAdmin = baseDb.users.find((u) => u.id === 'usr_gp_admin')!;
    const gpTenantUser = baseDb.users.find((u) => u.id === 'usr_gp_tenant')!;
    const slAdmin = baseDb.users.find((u) => u.id === 'usr_sl_admin')!;

    const today = todayIsoDate();
    const mAgo = (months: number): string => addMonthsIso(today, -months);
    const dAhead = (days: number): string => addDaysIso(today, days);
    const dAgo = (days: number): string => addDaysIso(today, -days);

    // Backfill INVOICE issue entries for all non-VOID, non-DRAFT invoices
    ledgerService.backfillLedger('org_gulf_prime');
    ledgerService.backfillLedger('org_skyline');

  const getLeaseInvoices = (orgId: string, leaseId: string) => {
    const all = invoiceRepository
      .findAll(orgId)
      .filter((i) => i.leaseId === leaseId && i.status !== 'VOID')
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    return {
      deposit: all.find((i) => i.type === 'DEPOSIT') ?? null,
      rents: all.filter((i) => i.type === 'RENT'),
    };
  };

  // 1. Layla Hassan (lse_gp_01, Unit 101 - 60/40 Co-owned by Khalid & Mariam)
  const laylaInv = getLeaseInvoices('org_gulf_prime', 'lse_gp_01');
  if (laylaInv.deposit) {
    recordSeedGatewayCardPayment({
      organization: gpOrg,
      invoice: laylaInv.deposit,
      actorId: gpTenantUser.id,
      amountMinor: laylaInv.deposit.amountMinor,
      receivedDate: mAgo(3),
      graceDays: 5,
      cardLast4: '4242',
    });
  }
  if (laylaInv.rents[0]) {
    recordSeedGatewayCardPayment({
      organization: gpOrg,
      invoice: laylaInv.rents[0],
      actorId: gpTenantUser.id,
      amountMinor: laylaInv.rents[0].amountMinor,
      receivedDate: mAgo(3),
      graceDays: 5,
      cardLast4: '4242',
    });
  }
  if (laylaInv.rents[1]) {
    billingService.recordManualPayment(gpAdmin, {
      invoiceId: laylaInv.rents[1].id,
      amountMinor: laylaInv.rents[1].amountMinor,
      method: 'BANK_TRANSFER',
      reference: 'FT-ENBD-994120',
      receivedDate: mAgo(2),
      proofFile: {
        name: 'Layla_Unit101_Transfer_Slip.png',
        mimeType: 'image/png',
        sizeBytes: 96,
        dataUrl: SAMPLE_PROOF_PNG_DATA_URL,
      },
    });
  }
  // Leave laylaInv.rents[2+] unpaid/overdue so Layla immediately has open invoices to pay in Portal!

  // 2. Daniel Mercer (lse_gp_02, Unit 201) - includes PARTIALLY_PAID on current/open rent slice
  const danielInv = getLeaseInvoices('org_gulf_prime', 'lse_gp_02');
  if (danielInv.deposit) {
    billingService.recordManualPayment(gpAdmin, {
      invoiceId: danielInv.deposit.id,
      amountMinor: danielInv.deposit.amountMinor,
      method: 'CASH',
      reference: 'CASH-RCPT-201',
      receivedDate: mAgo(4),
    });
  }
  if (danielInv.rents[0]) {
    recordSeedGatewayCardPayment({
      organization: gpOrg,
      invoice: danielInv.rents[0],
      actorId: gpAdmin.id,
      amountMinor: danielInv.rents[0].amountMinor,
      receivedDate: mAgo(4),
      graceDays: 5,
      cardLast4: '4242',
    });
  }
  if (danielInv.rents[1]) {
    billingService.recordManualPayment(gpAdmin, {
      invoiceId: danielInv.rents[1].id,
      amountMinor: danielInv.rents[1].amountMinor,
      method: 'BANK_TRANSFER',
      reference: 'SWIFT-UK-44120',
      receivedDate: mAgo(3),
    });
  }
  const danielCurrentSlice =
    danielInv.rents.find((r) => r.dueDate >= dAgo(5) && r.balanceMinor > 600000) ??
    danielInv.rents[danielInv.rents.length - 1];
  if (danielCurrentSlice && danielCurrentSlice.balanceMinor > 600000) {
    billingService.recordManualPayment(gpAdmin, {
      invoiceId: danielCurrentSlice.id,
      amountMinor: 600000,
      method: 'BANK_TRANSFER',
      reference: 'PARTIAL-WIRE-201',
      receivedDate: today,
      proofFile: {
        name: 'Daniel_Partial_Wire_Advice.png',
        mimeType: 'image/png',
        sizeBytes: 96,
        dataUrl: SAMPLE_PROOF_PNG_DATA_URL,
      },
    });
  }

  // 3. Aisha Al Balushi (lse_gp_03, Unit 321 - Quarterly) -> CLEARED cheque
  const aishaInv = getLeaseInvoices('org_gulf_prime', 'lse_gp_03');
  if (aishaInv.deposit) {
    billingService.recordManualPayment(gpAdmin, {
      invoiceId: aishaInv.deposit.id,
      amountMinor: aishaInv.deposit.amountMinor,
      method: 'BANK_TRANSFER',
      reference: 'OMAN-WIRE-321',
      receivedDate: mAgo(2),
    });
  }
  if (aishaInv.rents[0]) {
    const res = billingService.recordManualPayment(gpAdmin, {
      invoiceId: aishaInv.rents[0].id,
      amountMinor: aishaInv.rents[0].amountMinor,
      method: 'CHEQUE',
      reference: 'PDC Q1 Rent Unit 321',
      receivedDate: mAgo(2),
      chequeNumber: '774102',
      bankName: 'Abu Dhabi Commercial Bank',
      chequeDate: dAgo(10),
    });
    if (res.cheque) {
      billingService.depositCheque(gpAdmin, res.cheque.id);
      billingService.clearCheque(gpAdmin, res.cheque.id);
    }
  }

  // 4. Soren Lindqvist (lse_gp_04, Penthouse 401) -> Multi-month history + 1 BOUNCED cheque (with BOUNCE_FEE)
  const sorenInv = getLeaseInvoices('org_gulf_prime', 'lse_gp_04');
  if (sorenInv.deposit) {
    billingService.recordManualPayment(gpAdmin, {
      invoiceId: sorenInv.deposit.id,
      amountMinor: sorenInv.deposit.amountMinor,
      method: 'BANK_TRANSFER',
      reference: 'SEB-VIP-401-DEP',
      receivedDate: mAgo(5),
    });
  }
  if (sorenInv.rents[0]) {
    recordSeedGatewayCardPayment({
      organization: gpOrg,
      invoice: sorenInv.rents[0],
      actorId: gpAdmin.id,
      amountMinor: sorenInv.rents[0].amountMinor,
      receivedDate: mAgo(5),
      graceDays: 5,
      cardLast4: '4242',
    });
  }
  if (sorenInv.rents[1]) {
    billingService.recordManualPayment(gpAdmin, {
      invoiceId: sorenInv.rents[1].id,
      amountMinor: sorenInv.rents[1].amountMinor,
      method: 'BANK_TRANSFER',
      reference: 'SEB-VIP-401-M2',
      receivedDate: mAgo(4),
    });
  }
  if (sorenInv.rents[2]) {
    billingService.recordManualPayment(gpAdmin, {
      invoiceId: sorenInv.rents[2].id,
      amountMinor: sorenInv.rents[2].amountMinor,
      method: 'BANK_TRANSFER',
      reference: 'SEB-VIP-401-M3',
      receivedDate: mAgo(3),
    });
  }
  if (sorenInv.rents[3]) {
    const chqRes = billingService.recordManualPayment(gpAdmin, {
      invoiceId: sorenInv.rents[3].id,
      amountMinor: sorenInv.rents[3].amountMinor,
      method: 'CHEQUE',
      reference: 'Cheque for Penthouse 401',
      receivedDate: mAgo(2),
      chequeNumber: '882019',
      bankName: 'Mashreq Bank',
      chequeDate: dAgo(12),
    });
    if (chqRes.cheque) {
      billingService.depositCheque(gpAdmin, chqRes.cheque.id);
      billingService.clearCheque(gpAdmin, chqRes.cheque.id);
      billingService.bounceCheque(
        gpAdmin,
        chqRes.cheque.id,
        'Returned unpaid by clearing bank (NSF)'
      );
    }
  }

  // 5. Priya Nair (lse_gp_05, Penthouse 402) -> Post-dated cheque RECEIVED due in 3 days
  const priyaInv = getLeaseInvoices('org_gulf_prime', 'lse_gp_05');
  if (priyaInv.deposit) {
    billingService.recordManualPayment(gpAdmin, {
      invoiceId: priyaInv.deposit.id,
      amountMinor: priyaInv.deposit.amountMinor,
      method: 'CASH',
      reference: 'CASH-PH402-DEP',
      receivedDate: mAgo(1),
    });
  }
  if (priyaInv.rents[0]) {
    billingService.recordManualPayment(gpAdmin, {
      invoiceId: priyaInv.rents[0].id,
      amountMinor: priyaInv.rents[0].amountMinor,
      method: 'CHEQUE',
      reference: 'PDC Rent Penthouse 402',
      receivedDate: dAgo(5),
      chequeNumber: '904511',
      bankName: 'Emirates NBD',
      chequeDate: dAhead(3),
    });
  }

  // 6. Zaid Al Harbi (lse_gp_06, Creek Unit 101) -> Late fee applied & paid + 2nd overdue late fee open
  const zaidInv = getLeaseInvoices('org_gulf_prime', 'lse_gp_06');
  if (zaidInv.deposit) {
    billingService.recordManualPayment(gpAdmin, {
      invoiceId: zaidInv.deposit.id,
      amountMinor: zaidInv.deposit.amountMinor,
      method: 'CASH',
      reference: 'CASH-CREEK-101',
      receivedDate: mAgo(4),
    });
  }
  if (zaidInv.rents[0]) {
    billingService.recordManualPayment(gpAdmin, {
      invoiceId: zaidInv.rents[0].id,
      amountMinor: zaidInv.rents[0].amountMinor,
      method: 'BANK_TRANSFER',
      reference: 'SA-WIRE-101-M1',
      receivedDate: mAgo(4),
    });
  }
  if (zaidInv.rents[1] && zaidInv.rents[1].status === 'OVERDUE') {
    const feeInv = billingService.applyLateFee(gpAdmin, zaidInv.rents[1].id);
    billingService.recordManualPayment(gpAdmin, {
      invoiceId: zaidInv.rents[1].id,
      amountMinor: zaidInv.rents[1].amountMinor,
      method: 'BANK_TRANSFER',
      reference: 'SA-WIRE-101-M2',
      receivedDate: mAgo(2),
    });
    billingService.recordManualPayment(gpAdmin, {
      invoiceId: feeInv.id,
      amountMinor: feeInv.amountMinor,
      method: 'BANK_TRANSFER',
      reference: 'SA-WIRE-101-LATEFEE',
      receivedDate: mAgo(2),
    });
  }
  if (zaidInv.rents[2] && zaidInv.rents[2].status === 'OVERDUE') {
    billingService.applyLateFee(gpAdmin, zaidInv.rents[2].id);
  }

  // 7. Camille Laurent (lse_gp_07, Creek Unit 102) -> Late fee applied & WAIVED
  const camilleInv = getLeaseInvoices('org_gulf_prime', 'lse_gp_07');
  if (camilleInv.deposit) {
    recordSeedGatewayCardPayment({
      organization: gpOrg,
      invoice: camilleInv.deposit,
      actorId: gpAdmin.id,
      amountMinor: camilleInv.deposit.amountMinor,
      receivedDate: mAgo(3),
      graceDays: 5,
      cardLast4: '4242',
    });
  }
  if (camilleInv.rents[0]) {
    billingService.recordManualPayment(gpAdmin, {
      invoiceId: camilleInv.rents[0].id,
      amountMinor: camilleInv.rents[0].amountMinor,
      method: 'BANK_TRANSFER',
      reference: 'FR-SEPA-102-M1',
      receivedDate: mAgo(3),
    });
  }
  if (camilleInv.rents[1] && camilleInv.rents[1].status === 'OVERDUE') {
    const waivedFee = billingService.applyLateFee(gpAdmin, camilleInv.rents[1].id);
    billingService.waiveLateFee(
      gpAdmin,
      waivedFee.id,
      'Courtesy waiver during international wire settlement window'
    );
  }

  // 8. Bilal Qureshi (lse_gp_08, Creek Unit 202) -> DEPOSITED cheque due in 2 days
  const bilalInv = getLeaseInvoices('org_gulf_prime', 'lse_gp_08');
  if (bilalInv.deposit) {
    billingService.recordManualPayment(gpAdmin, {
      invoiceId: bilalInv.deposit.id,
      amountMinor: bilalInv.deposit.amountMinor,
      method: 'BANK_TRANSFER',
      reference: 'FAB-DEP-202',
      receivedDate: mAgo(5),
    });
  }
  if (bilalInv.rents[0]) {
    billingService.recordManualPayment(gpAdmin, {
      invoiceId: bilalInv.rents[0].id,
      amountMinor: bilalInv.rents[0].amountMinor,
      method: 'BANK_TRANSFER',
      reference: 'FAB-Q1-202',
      receivedDate: mAgo(5),
    });
  }
  if (bilalInv.rents[1]) {
    const chqDep = billingService.recordManualPayment(gpAdmin, {
      invoiceId: bilalInv.rents[1].id,
      amountMinor: bilalInv.rents[1].amountMinor,
      method: 'CHEQUE',
      reference: 'Quarterly PDC Unit 202',
      receivedDate: dAgo(4),
      chequeNumber: '661204',
      bankName: 'Dubai Islamic Bank',
      chequeDate: dAhead(2),
    });
    if (chqDep.cheque) {
      billingService.depositCheque(gpAdmin, chqDep.cheque.id);
    }
  }

  // 9. Nour El Din Mansour (lse_gp_09, Creek Unit 301) -> PARTIALLY_REFUNDED manual payment
  const nourInv = getLeaseInvoices('org_gulf_prime', 'lse_gp_09');
  if (nourInv.deposit) {
    const depPay = billingService.recordManualPayment(gpAdmin, {
      invoiceId: nourInv.deposit.id,
      amountMinor: nourInv.deposit.amountMinor,
      method: 'BANK_TRANSFER',
      reference: 'CIB-EG-301-DEP',
      receivedDate: mAgo(2),
    });
    void billingService.refundPayment(
      gpAdmin,
      depPay.payment.id,
      200000,
      'Security deposit reduction addendum approved'
    );
  }
  if (nourInv.rents[0]) {
    recordSeedGatewayCardPayment({
      organization: gpOrg,
      invoice: nourInv.rents[0],
      actorId: gpAdmin.id,
      amountMinor: nourInv.rents[0].amountMinor,
      receivedDate: mAgo(2),
      graceDays: 5,
      cardLast4: '4242',
    });
  }

  // 10. Commercial leases (Verve Coffee lse_gp_11 & Meridian Legal lse_gp_12)
  const verveInv = getLeaseInvoices('org_gulf_prime', 'lse_gp_11');
  if (verveInv.rents[0]) {
    billingService.recordManualPayment(gpAdmin, {
      invoiceId: verveInv.rents[0].id,
      amountMinor: verveInv.rents[0].amountMinor,
      method: 'BANK_TRANSFER',
      reference: 'VERVE-CORP-Q1',
      receivedDate: mAgo(5),
    });
  }
  const meridianInv = getLeaseInvoices('org_gulf_prime', 'lse_gp_12');
  if (meridianInv.rents[0]) {
    recordSeedGatewayCardPayment({
      organization: gpOrg,
      invoice: meridianInv.rents[0],
      actorId: gpAdmin.id,
      amountMinor: meridianInv.rents[0].amountMinor,
      receivedDate: mAgo(4),
      graceDays: 5,
      cardLast4: '4242',
    });
  }
  if (meridianInv.rents[1]) {
    billingService.recordManualPayment(gpAdmin, {
      invoiceId: meridianInv.rents[1].id,
      amountMinor: meridianInv.rents[1].amountMinor,
      method: 'BANK_TRANSFER',
      reference: 'MERIDIAN-WIRE-M2',
      receivedDate: mAgo(1),
    });
  }

  // 11. Skyline Estates (org_skyline, lse_sl_01 - USD isolated portfolio)
  const skylineInv = getLeaseInvoices('org_skyline', 'lse_sl_01');
  if (skylineInv.deposit) {
    recordSeedGatewayCardPayment({
      organization: slOrg,
      invoice: skylineInv.deposit,
      actorId: slAdmin.id,
      amountMinor: skylineInv.deposit.amountMinor,
      receivedDate: mAgo(3),
      graceDays: 5,
      cardLast4: '4242',
    });
  }
  if (skylineInv.rents[0]) {
    billingService.recordManualPayment(slAdmin, {
      invoiceId: skylineInv.rents[0].id,
      amountMinor: skylineInv.rents[0].amountMinor,
      method: 'BANK_TRANSFER',
      reference: 'ACH-US-101-M1',
      receivedDate: mAgo(2),
    });
  }

    return readDatabase()!;
  } finally {
    setActiveTenantOrganizationId(prevScope);
  }
}

function applyStep4SeedMaintenance(baseDb: RentFlowDatabase): RentFlowDatabase {
  const prevScope = getActiveTenantOrganizationId();
  setActiveTenantOrganizationId('platform');
  try {
    writeDatabase(baseDb);

    const gpOrg = baseDb.organizations.find((o) => o.id === 'org_gulf_prime')!;
    const slOrg = baseDb.organizations.find((o) => o.id === 'org_skyline')!;
    const gpAdmin = baseDb.users.find((u) => u.id === 'usr_gp_admin')!;
    const gpMgr1 = baseDb.users.find((u) => u.id === 'usr_gp_mgr_1')!;
    const gpTenant = baseDb.users.find((u) => u.id === 'usr_gp_tenant')!;
    const slAdmin = baseDb.users.find((u) => u.id === 'usr_sl_admin')!;

    const gpSettings = getOrgMaintenanceSettings(gpOrg);
    const slSettings = getOrgMaintenanceSettings(slOrg);
    const today = todayIsoDate();
    const hoursAgoIso = (h: number): string => new Date(Date.now() - h * 3600_000).toISOString();
    const hoursAheadIso = (h: number): string => new Date(Date.now() + h * 3600_000).toISOString();
    const dAhead = (days: number): string => addDaysIso(today, days);
    const dAgo = (days: number): string => addDaysIso(today, -days);

    const createSeedPhotoDoc = (params: {
      orgId: string;
      entityType: 'MAINTENANCE_TICKET' | 'VENDOR_JOB';
      entityId: string;
      name: string;
      uploadedBy: string;
      createdAt: string;
    }): string => {
      const doc = documentRepository.create(
        {
          id: generateId('doc'),
          organizationId: params.orgId,
          entityType: params.entityType,
          entityId: params.entityId,
          name: params.name,
          mimeType: 'image/png',
          sizeBytes: 96,
          dataUrl: SAMPLE_PROOF_PNG_DATA_URL,
          uploadedBy: params.uploadedBy,
          createdAt: params.createdAt,
        },
        params.orgId
      );
      return doc.id;
    };

    const addTicketDirect = (params: {
      id: string;
      orgId: string;
      buildingId: string;
      unitId?: string;
      raisedBy: string;
      raisedByRole: User['role'];
      title: string;
      description: string;
      category: MaintenanceTicket['category'];
      urgency: MaintenanceTicket['urgency'];
      status: MaintenanceTicket['status'];
      location: MaintenanceTicket['location'];
      costResponsibility: MaintenanceTicket['costResponsibility'];
      estimatedCostMinor?: number;
      finalCostMinor?: number;
      vendorId?: string;
      createdHoursAgo: number;
      safetyRisk?: boolean;
      rating?: MaintenanceTicket['rating'];
      reopenCount?: number;
      source?: MaintenanceTicket['source'];
    }): MaintenanceTicket => {
      const createdAt = hoursAgoIso(params.createdHoursAgo);
      const year = Number(createdAt.slice(0, 4));
      const number = maintenanceTicketRepository.nextTicketNumber(year, params.orgId);
      const settings = params.orgId === 'org_gulf_prime' ? gpSettings : slSettings;
      const deadlines = computeSlaDeadlines(createdAt, params.urgency, settings);
      const closedAt =
        params.status === 'CLOSED' || params.status === 'REJECTED' || params.status === 'CANCELLED'
          ? hoursAgoIso(Math.max(1, params.createdHoursAgo - 6))
          : undefined;

      const t = maintenanceTicketRepository.create(
        {
          id: params.id,
          organizationId: params.orgId,
          number,
          unitId: params.unitId,
          buildingId: params.buildingId,
          raisedBy: params.raisedBy,
          raisedByRole: params.raisedByRole,
          title: params.title,
          description: params.description,
          category: params.category,
          urgency: params.urgency,
          status: params.status,
          location: params.location,
          photoDocumentIds: [],
          preferredTimeSlots: ['Morning (09:00–12:00)'],
          permissionToEnter: true,
          accessInstructions: 'Lobby concierge holds spare key.',
          estimatedCostMinor: params.estimatedCostMinor,
          finalCostMinor: params.finalCostMinor,
          costResponsibility: params.costResponsibility,
          unitUninhabitable: false,
          vendorId: params.vendorId,
          source: params.source ?? 'TENANT',
          triage: {
            suggestedCategory: params.category,
            suggestedUrgency: params.urgency,
            summary: `Rule-based classification: ${params.category} (${params.urgency})`,
            safetyRisk: Boolean(params.safetyRisk),
            confidence: 0.9,
            provider: 'rule-based-v1',
            accepted: true,
          },
          rating: params.rating,
          reopenCount: params.reopenCount ?? 0,
          firstRespondedAt:
            params.status === 'NEW' ? undefined : hoursAgoIso(Math.max(1, params.createdHoursAgo - 1)),
          slaResponseDeadline: deadlines.slaResponseDeadline,
          slaResolutionDeadline: deadlines.slaResolutionDeadline,
          slaResponseBreached:
            params.status === 'NEW' && new Date(deadlines.slaResponseDeadline).getTime() < Date.now(),
          slaResolutionBreached:
            params.status !== 'CLOSED' &&
            params.status !== 'COMPLETED' &&
            new Date(deadlines.slaResolutionDeadline).getTime() < Date.now(),
          createdAt,
          updatedAt: hoursAgoIso(1),
          closedAt,
        },
        params.orgId
      );

      ticketEventRepository.create(
        {
          id: generateId('mev'),
          organizationId: params.orgId,
          ticketId: t.id,
          actorId: params.raisedBy,
          actorRole: params.raisedByRole,
          type: 'CREATED',
          payload: { number: t.number, urgency: t.urgency, category: t.category },
          createdAt,
        },
        params.orgId
      );

      return t;
    };

    const addCompletedJobWithLedger = (params: {
      ticket: MaintenanceTicket;
      vendorId: string;
      labourMinor: number;
      materialsMinor: number;
      otherMinor: number;
      paidRef?: string;
      completedDate: string;
    }): VendorJob => {
      const total = params.labourMinor + params.materialsMinor + params.otherMinor;
      const orgId = params.ticket.organizationId;
      const jobId = generateId('job');
      const paidIso = params.paidRef ? `${params.completedDate}T16:00:00.000Z` : undefined;
      const job = vendorJobRepository.create(
        {
          id: jobId,
          organizationId: orgId,
          ticketId: params.ticket.id,
          vendorId: params.vendorId,
          status: 'DONE',
          offeredAt: params.ticket.createdAt,
          offerExpiresAt: hoursAheadIso(12),
          acceptedAt: params.ticket.createdAt,
          startedAt: params.ticket.createdAt,
          completedAt: `${params.completedDate}T14:00:00.000Z`,
          beforePhotoIds: [],
          afterPhotoIds: [],
          costBreakdown: {
            labourMinor: params.labourMinor,
            materialsMinor: params.materialsMinor,
            otherMinor: params.otherMinor,
          },
          finalCostMinor: total,
          vendorPaidAt: paidIso,
          vendorPaymentRef: params.paidRef,
          notes: 'Work completed and verified.',
          createdAt: params.ticket.createdAt,
          updatedAt: `${params.completedDate}T14:00:00.000Z`,
        },
        orgId
      );

      maintenanceTicketRepository.update(
        params.ticket.id,
        { activeJobId: job.id, finalCostMinor: total },
        orgId
      );

      const updatedTicket: MaintenanceTicket = {
        ...params.ticket,
        activeJobId: job.id,
        finalCostMinor: total,
      };

      ledgerService.postVendorJobExpense(job, updatedTicket, params.completedDate);

      if (updatedTicket.costResponsibility === 'OWNER') {
        ledgerService.postOwnerMaintenanceRecharge(job, updatedTicket, params.completedDate);
      } else if (updatedTicket.costResponsibility === 'TENANT' && updatedTicket.unitId) {
        const lease = leaseRepositoryFallbackForSeed(orgId, updatedTicket.unitId);
        if (lease) {
          const dueDate = addDaysIso(params.completedDate, 14);
          const inv = invoiceRepository.create(
            {
              id: generateId('inv'),
              organizationId: orgId,
              leaseId: lease.id,
              unitId: updatedTicket.unitId,
              tenantId: lease.tenantId,
              number: invoiceRepository.nextInvoiceNumber(Number(params.completedDate.slice(0, 4)), orgId),
              type: 'MAINTENANCE_CHARGE',
              periodStart: params.completedDate,
              periodEnd: dueDate,
              amountMinor: total,
              paidMinor: 0,
              balanceMinor: total,
              dueDate,
              status: 'ISSUED',
              idempotencyKey: `mnt_chg_${updatedTicket.id}_${job.id}`,
              createdAt: `${params.completedDate}T14:00:00.000Z`,
            },
            orgId
          );
          maintenanceTicketRepository.update(
            updatedTicket.id,
            { maintenanceChargeInvoiceId: inv.id },
            orgId
          );
          ledgerService.postInvoiceIssued(inv, params.completedDate);
        }
      }

      if (params.paidRef) {
        ledgerService.postVendorPaymentRecorded({
          job,
          ticket: updatedTicket,
          reference: params.paidRef,
          date: params.completedDate,
        });
      }

      return job;
    };

    function leaseRepositoryFallbackForSeed(orgId: string, unitId: string): Lease | undefined {
      return readDatabase()?.leases.find(
        (l) => l.organizationId === orgId && l.unitId === unitId && (l.status === 'ACTIVE' || l.status === 'EXPIRING')
      );
    }

    // =====================================
    // 14 GULF PRIME TICKETS
    // =====================================
    // 1. NEW (Layla Unit 101)
    const m1 = addTicketDirect({
      id: 'mnt_gp_01',
      orgId: 'org_gulf_prime',
      buildingId: 'bld_gp_marina',
      unitId: 'unt_gp_01',
      raisedBy: gpTenant.id,
      raisedByRole: 'TENANT',
      title: 'Slow drip under kitchen sink trap',
      description: 'Water is pooling gently in the cabinet below the kitchen mixer.',
      category: 'PLUMBING',
      urgency: 'HIGH',
      status: 'NEW',
      location: 'inside unit',
      costResponsibility: 'UNDETERMINED',
      createdHoursAgo: 3,
    });
    const m1PhotoId = createSeedPhotoDoc({
      orgId: 'org_gulf_prime',
      entityType: 'MAINTENANCE_TICKET',
      entityId: m1.id,
      name: 'kitchen_sink_drip.png',
      uploadedBy: gpTenant.id,
      createdAt: m1.createdAt,
    });
    maintenanceTicketRepository.update(
      m1.id,
      { photoDocumentIds: [m1PhotoId] },
      'org_gulf_prime'
    );
    ticketCommentRepository.create(
      {
        id: generateId('tcm'),
        organizationId: 'org_gulf_prime',
        ticketId: m1.id,
        authorId: gpTenant.id,
        authorRole: 'TENANT',
        visibility: 'PUBLIC',
        body: 'Placed a tray underneath for now; available any morning this week.',
        attachmentDocumentIds: [],
        createdAt: hoursAgoIso(2),
      },
      'org_gulf_prime'
    );

    // 2. NEW EMERGENCY (Safety risk)
    addTicketDirect({
      id: 'mnt_gp_02',
      orgId: 'org_gulf_prime',
      buildingId: 'bld_gp_marina',
      unitId: 'unt_gp_02',
      raisedBy: gpMgr1.id,
      raisedByRole: 'BUILDING_MANAGER',
      title: 'Burning smell and sparks at DB breaker panel',
      description: 'Pre-move inspection detected sparks and electrical smell from main breaker.',
      category: 'ELECTRICAL',
      urgency: 'EMERGENCY',
      status: 'NEW',
      location: 'inside unit',
      costResponsibility: 'OWNER',
      safetyRisk: true,
      source: 'MANAGER',
      createdHoursAgo: 1,
    });

    // 3. TRIAGED (returned to TRIAGED after EXPIRED owner approval)
    const m3 = addTicketDirect({
      id: 'mnt_gp_03',
      orgId: 'org_gulf_prime',
      buildingId: 'bld_gp_marina',
      unitId: 'unt_gp_03',
      raisedBy: gpMgr1.id,
      raisedByRole: 'BUILDING_MANAGER',
      title: 'Master bedroom AC thermostat & smart relay upgrade',
      description: 'Previous owner approval window expired; returned to TRIAGED for re-quote.',
      category: 'HVAC',
      urgency: 'MEDIUM',
      status: 'TRIAGED',
      location: 'inside unit',
      costResponsibility: 'OWNER',
      estimatedCostMinor: 35000,
      source: 'MANAGER',
      createdHoursAgo: 135,
    });
    const apr3 = approvalRequestRepository.create(
      {
        id: 'apr_gp_03',
        organizationId: 'org_gulf_prime',
        ticketId: m3.id,
        ownerId: 'own_gp_01',
        estimatedCostMinor: 580000,
        status: 'EXPIRED',
        reason: 'Initial smart zoning upgrade estimate',
        expiresAt: hoursAgoIso(15),
        reminderSentAt: hoursAgoIso(111),
        escalatedAt: hoursAgoIso(87),
        createdAt: hoursAgoIso(135),
      },
      'org_gulf_prime'
    );
    maintenanceTicketRepository.update(m3.id, { approvalRequestId: apr3.id }, 'org_gulf_prime');

    // 4. AWAITING_APPROVAL (Khalid own_gp_01 > 500000 limit -> visible in Owner Portal!)
    const m4 = addTicketDirect({
      id: 'mnt_gp_04',
      orgId: 'org_gulf_prime',
      buildingId: 'bld_gp_marina',
      unitId: 'unt_gp_01',
      raisedBy: gpTenant.id,
      raisedByRole: 'TENANT',
      title: 'Living room FCU blower & compressor replacement',
      description: 'Fan coil unit seized; technician quoted full blower assembly replacement.',
      category: 'HVAC',
      urgency: 'HIGH',
      status: 'AWAITING_APPROVAL',
      location: 'inside unit',
      costResponsibility: 'OWNER',
      estimatedCostMinor: 650000,
      createdHoursAgo: 8,
    });
    const apr4 = approvalRequestRepository.create(
      {
        id: 'apr_gp_04',
        organizationId: 'org_gulf_prime',
        ticketId: m4.id,
        ownerId: 'own_gp_01',
        estimatedCostMinor: 650000,
        status: 'PENDING',
        expiresAt: hoursAheadIso(112),
        createdAt: hoursAgoIso(7),
      },
      'org_gulf_prime'
    );
    maintenanceTicketRepository.update(m4.id, { approvalRequestId: apr4.id }, 'org_gulf_prime');

    // 5. REJECTED by owner with comment
    const m5 = addTicketDirect({
      id: 'mnt_gp_05',
      orgId: 'org_gulf_prime',
      buildingId: 'bld_gp_marina',
      unitId: 'unt_gp_03',
      raisedBy: gpMgr1.id,
      raisedByRole: 'BUILDING_MANAGER',
      title: 'Balcony sliding door motorized frame upgrade',
      description: 'Optional acoustic track motorization quote declined by owner.',
      category: 'STRUCTURAL',
      urgency: 'LOW',
      status: 'REJECTED',
      location: 'inside unit',
      costResponsibility: 'OWNER',
      estimatedCostMinor: 720000,
      source: 'MANAGER',
      createdHoursAgo: 40,
    });
    const apr5 = approvalRequestRepository.create(
      {
        id: 'apr_gp_05',
        organizationId: 'org_gulf_prime',
        ticketId: m5.id,
        ownerId: 'own_gp_01',
        estimatedCostMinor: 720000,
        status: 'REJECTED',
        reason: 'Please perform standard manual track lubrication instead of motorizing.',
        respondedBy: 'usr_gp_owner',
        respondedAt: hoursAgoIso(18),
        expiresAt: hoursAheadIso(80),
        createdAt: hoursAgoIso(39),
      },
      'org_gulf_prime'
    );
    maintenanceTicketRepository.update(m5.id, { approvalRequestId: apr5.id }, 'org_gulf_prime');

    // 6. ASSIGNED (OFFERED to Apex MEP Services -> masked tenant contact in Vendor Portal!)
    const m6 = addTicketDirect({
      id: 'mnt_gp_06',
      orgId: 'org_gulf_prime',
      buildingId: 'bld_gp_marina',
      unitId: 'unt_gp_05',
      raisedBy: gpMgr1.id,
      raisedByRole: 'BUILDING_MANAGER',
      title: 'Bathroom mixer cartridge replacement',
      description: 'Hot/cold mixing valve stuck in warm position.',
      category: 'PLUMBING',
      urgency: 'MEDIUM',
      status: 'ASSIGNED',
      location: 'inside unit',
      costResponsibility: 'OWNER',
      estimatedCostMinor: 42000,
      vendorId: 'vnd_gp_01',
      source: 'MANAGER',
      createdHoursAgo: 6,
    });
    // Earlier declined job by CoolAir showing declined offer reassigned -> Apex MEP Services
    vendorJobRepository.create(
      {
        id: 'job_gp_06_declined',
        organizationId: 'org_gulf_prime',
        ticketId: m6.id,
        vendorId: 'vnd_gp_02',
        status: 'DECLINED',
        offeredAt: hoursAgoIso(5),
        offerExpiresAt: hoursAheadIso(7),
        declineReason: 'HVAC specialist team fully booked on Marina chiller inspection.',
        beforePhotoIds: [],
        afterPhotoIds: [],
        createdAt: hoursAgoIso(5),
        updatedAt: hoursAgoIso(4),
      },
      'org_gulf_prime'
    );
    const job6 = vendorJobRepository.create(
      {
        id: 'job_gp_06',
        organizationId: 'org_gulf_prime',
        ticketId: m6.id,
        vendorId: 'vnd_gp_01',
        status: 'OFFERED',
        offeredAt: hoursAgoIso(2),
        offerExpiresAt: hoursAheadIso(10),
        beforePhotoIds: [],
        afterPhotoIds: [],
        createdAt: hoursAgoIso(2),
        updatedAt: hoursAgoIso(2),
      },
      'org_gulf_prime'
    );
    maintenanceTicketRepository.update(m6.id, { activeJobId: job6.id }, 'org_gulf_prime');

    // 7. ASSIGNED (SCHEDULED with Apex MEP Services -> tenant contact revealed!)
    const m7 = addTicketDirect({
      id: 'mnt_gp_07',
      orgId: 'org_gulf_prime',
      buildingId: 'bld_gp_marina',
      unitId: 'unt_gp_07',
      raisedBy: gpAdmin.id,
      raisedByRole: 'AGENCY_ADMIN',
      title: 'Penthouse terrace LED dimmer module replacement',
      description: 'Two outdoor lighting zones flicker when dimmed below 40%.',
      category: 'ELECTRICAL',
      urgency: 'LOW',
      status: 'ASSIGNED',
      location: 'inside unit',
      costResponsibility: 'OWNER',
      estimatedCostMinor: 55000,
      vendorId: 'vnd_gp_01',
      source: 'OWNER',
      createdHoursAgo: 20,
    });
    const apr7 = approvalRequestRepository.create(
      {
        id: 'apr_gp_07_overrun',
        organizationId: 'org_gulf_prime',
        ticketId: m7.id,
        ownerId: 'own_gp_04',
        estimatedCostMinor: 55000,
        status: 'APPROVED',
        reason: 'cost overrun',
        respondedBy: gpAdmin.id,
        respondedAt: hoursAgoIso(19),
        expiresAt: hoursAheadIso(90),
        createdAt: hoursAgoIso(19),
      },
      'org_gulf_prime'
    );
    const job7 = vendorJobRepository.create(
      {
        id: 'job_gp_07',
        organizationId: 'org_gulf_prime',
        ticketId: m7.id,
        vendorId: 'vnd_gp_01',
        status: 'SCHEDULED',
        offeredAt: hoursAgoIso(18),
        offerExpiresAt: hoursAgoIso(6),
        acceptedAt: hoursAgoIso(17),
        scheduledWindowStart: `${dAhead(1)}T10:00:00`,
        scheduledWindowEnd: `${dAhead(1)}T12:00:00`,
        beforePhotoIds: [],
        afterPhotoIds: [],
        createdAt: hoursAgoIso(18),
        updatedAt: hoursAgoIso(16),
      },
      'org_gulf_prime'
    );
    maintenanceTicketRepository.update(
      m7.id,
      { activeJobId: job7.id, approvalRequestId: apr7.id },
      'org_gulf_prime'
    );

    // 8. IN_PROGRESS (Apex MEP Services on site, ready to Complete)
    const m8 = addTicketDirect({
      id: 'mnt_gp_08',
      orgId: 'org_gulf_prime',
      buildingId: 'bld_gp_palm',
      unitId: 'unt_gp_17',
      raisedBy: gpMgr1.id,
      raisedByRole: 'BUILDING_MANAGER',
      title: 'Retail shop chiller drain line flush & pump',
      description: 'Condensate pan overflowed near back storage room.',
      category: 'HVAC',
      urgency: 'HIGH',
      status: 'IN_PROGRESS',
      location: 'inside unit',
      costResponsibility: 'OWNER',
      estimatedCostMinor: 95000,
      vendorId: 'vnd_gp_01',
      source: 'MANAGER',
      createdHoursAgo: 14,
    });
    const job8 = vendorJobRepository.create(
      {
        id: 'job_gp_08',
        organizationId: 'org_gulf_prime',
        ticketId: m8.id,
        vendorId: 'vnd_gp_01',
        status: 'IN_PROGRESS',
        offeredAt: hoursAgoIso(12),
        offerExpiresAt: hoursAheadIso(0),
        acceptedAt: hoursAgoIso(11),
        startedAt: hoursAgoIso(3),
        beforePhotoIds: [],
        afterPhotoIds: [],
        createdAt: hoursAgoIso(12),
        updatedAt: hoursAgoIso(3),
      },
      'org_gulf_prime'
    );
    maintenanceTicketRepository.update(m8.id, { activeJobId: job8.id }, 'org_gulf_prime');

    // 9. COMPLETED (OWNER 60/40 odd remainder 50125 minor = AED 501.25, UNPAID vendor)
    const m9 = addTicketDirect({
      id: 'mnt_gp_09',
      orgId: 'org_gulf_prime',
      buildingId: 'bld_gp_marina',
      unitId: 'unt_gp_01',
      raisedBy: gpTenant.id,
      raisedByRole: 'TENANT',
      title: 'Bathroom flexible hose & angle valve replacement',
      description: 'Replaced corroded angle valve and braided hose.',
      category: 'PLUMBING',
      urgency: 'HIGH',
      status: 'COMPLETED',
      location: 'inside unit',
      costResponsibility: 'OWNER',
      estimatedCostMinor: 50000,
      vendorId: 'vnd_gp_01',
      createdHoursAgo: 36,
    });
    const job9 = addCompletedJobWithLedger({
      ticket: m9,
      vendorId: 'vnd_gp_01',
      labourMinor: 30000,
      materialsMinor: 15125,
      otherMinor: 5000,
      completedDate: dAgo(1),
    });
    const job9BeforeId = createSeedPhotoDoc({
      orgId: 'org_gulf_prime',
      entityType: 'VENDOR_JOB',
      entityId: job9.id,
      name: 'angle_valve_before.png',
      uploadedBy: 'usr_gp_vendor',
      createdAt: m9.createdAt,
    });
    const job9AfterId = createSeedPhotoDoc({
      orgId: 'org_gulf_prime',
      entityType: 'VENDOR_JOB',
      entityId: job9.id,
      name: 'angle_valve_after.png',
      uploadedBy: 'usr_gp_vendor',
      createdAt: job9.completedAt ?? m9.createdAt,
    });
    vendorJobRepository.update(
      job9.id,
      { beforePhotoIds: [job9BeforeId], afterPhotoIds: [job9AfterId] },
      'org_gulf_prime'
    );

    // 10. CANCELLED (tenant withdrew request before vendor dispatch)
    const m10 = addTicketDirect({
      id: 'mnt_gp_10',
      orgId: 'org_gulf_prime',
      buildingId: 'bld_gp_creek',
      unitId: 'unt_gp_09',
      raisedBy: gpAdmin.id,
      raisedByRole: 'AGENCY_ADMIN',
      title: 'Built-in induction hob igniter check',
      description: 'Circuit breaker reset resolved the ignition issue; ticket cancelled.',
      category: 'APPLIANCE',
      urgency: 'LOW',
      status: 'CANCELLED',
      location: 'inside unit',
      costResponsibility: 'OWNER',
      source: 'TENANT',
      createdHoursAgo: 70,
    });
    ticketEventRepository.create(
      {
        id: generateId('mev'),
        organizationId: 'org_gulf_prime',
        ticketId: m10.id,
        actorId: gpAdmin.id,
        actorRole: 'AGENCY_ADMIN',
        type: 'STATUS_CHANGED',
        payload: { from: 'NEW', to: 'CANCELLED', reason: 'Resolved by breaker reset prior to dispatch' },
        createdAt: hoursAgoIso(68),
      },
      'org_gulf_prime'
    );

    // 11. COMPLETED (TENANT responsibility -> MAINTENANCE_CHARGE invoice due +14d)
    const m11 = addTicketDirect({
      id: 'mnt_gp_11',
      orgId: 'org_gulf_prime',
      buildingId: 'bld_gp_creek',
      unitId: 'unt_gp_10',
      raisedBy: gpAdmin.id,
      raisedByRole: 'AGENCY_ADMIN',
      title: 'Broken smart lock keypad battery cover',
      description: 'Physical impact damage confirmed; tenant-charged repair.',
      category: 'STRUCTURAL',
      urgency: 'MEDIUM',
      status: 'COMPLETED',
      location: 'inside unit',
      costResponsibility: 'TENANT',
      estimatedCostMinor: 85000,
      vendorId: 'vnd_gp_01',
      source: 'MANAGER',
      createdHoursAgo: 60,
    });
    addCompletedJobWithLedger({
      ticket: m11,
      vendorId: 'vnd_gp_01',
      labourMinor: 40000,
      materialsMinor: 45000,
      otherMinor: 0,
      completedDate: dAgo(2),
    });

    // 12. COMPLETED (AGENCY absorbed common area)
    const m12 = addTicketDirect({
      id: 'mnt_gp_12',
      orgId: 'org_gulf_prime',
      buildingId: 'bld_gp_palm',
      raisedBy: gpMgr1.id,
      raisedByRole: 'BUILDING_MANAGER',
      title: 'Podium lobby deep floor scrub & sanitization',
      description: 'Post-renovation marble polishing and entrance sanitation.',
      category: 'CLEANING',
      urgency: 'LOW',
      status: 'COMPLETED',
      location: 'common area',
      costResponsibility: 'AGENCY',
      estimatedCostMinor: 45000,
      vendorId: 'vnd_gp_03',
      source: 'MANAGER',
      createdHoursAgo: 48,
    });
    addCompletedJobWithLedger({
      ticket: m12,
      vendorId: 'vnd_gp_03',
      labourMinor: 35000,
      materialsMinor: 10000,
      otherMinor: 0,
      completedDate: dAgo(1),
    });

    // 13. COMPLETED (UNDETERMINED responsibility — demonstrates close guard!)
    const m13 = addTicketDirect({
      id: 'mnt_gp_13',
      orgId: 'org_gulf_prime',
      buildingId: 'bld_gp_creek',
      unitId: 'unt_gp_12',
      raisedBy: gpAdmin.id,
      raisedByRole: 'AGENCY_ADMIN',
      title: 'Kitchen drain fly gel treatment',
      description: 'Awaiting inspection report to confirm whether pipe seal or tenant waste.',
      category: 'PEST',
      urgency: 'MEDIUM',
      status: 'COMPLETED',
      location: 'inside unit',
      costResponsibility: 'UNDETERMINED',
      estimatedCostMinor: 60000,
      vendorId: 'vnd_gp_03',
      source: 'MANAGER',
      createdHoursAgo: 28,
    });
    addCompletedJobWithLedger({
      ticket: m13,
      vendorId: 'vnd_gp_03',
      labourMinor: 45000,
      materialsMinor: 15000,
      otherMinor: 0,
      completedDate: dAgo(1),
    });

    // 14. CLOSED (with 5-star rating, reopenCount: 1, PUBLIC + INTERNAL staff comments)
    const m14 = addTicketDirect({
      id: 'mnt_gp_14',
      orgId: 'org_gulf_prime',
      buildingId: 'bld_gp_creek',
      unitId: 'unt_gp_13',
      raisedBy: gpAdmin.id,
      raisedByRole: 'AGENCY_ADMIN',
      title: 'Split AC duct insulation & damper repair',
      description: 'Resolved air balancing issue after follow-up visit.',
      category: 'HVAC',
      urgency: 'MEDIUM',
      status: 'CLOSED',
      location: 'inside unit',
      costResponsibility: 'OWNER',
      estimatedCostMinor: 95000,
      vendorId: 'vnd_gp_02',
      reopenCount: 1,
      rating: {
        stars: 5,
        comment: 'Second balancing visit solved the airflow completely.',
        ratedAt: hoursAgoIso(12),
        ratedBy: gpAdmin.id,
      },
      source: 'MANAGER',
      createdHoursAgo: 120,
    });
    addCompletedJobWithLedger({
      ticket: m14,
      vendorId: 'vnd_gp_02',
      labourMinor: 55000,
      materialsMinor: 40000,
      otherMinor: 0,
      paidRef: 'FT-VND-44109',
      completedDate: dAgo(4),
    });
    ticketEventRepository.create(
      {
        id: generateId('mev'),
        organizationId: 'org_gulf_prime',
        ticketId: m14.id,
        actorId: gpAdmin.id,
        actorRole: 'AGENCY_ADMIN',
        type: 'STATUS_CHANGED',
        payload: { from: 'COMPLETED', to: 'CLOSED', reason: 'auto-closed, no response' },
        createdAt: hoursAgoIso(12),
      },
      'org_gulf_prime'
    );
    ticketCommentRepository.create(
      {
        id: 'tcm_gp_pub_14',
        organizationId: 'org_gulf_prime',
        ticketId: m14.id,
        authorId: gpAdmin.id,
        authorRole: 'AGENCY_ADMIN',
        visibility: 'PUBLIC',
        body: 'Duct damper calibrated and airflow confirmed normal.',
        attachmentDocumentIds: [],
        createdAt: hoursAgoIso(24),
      },
      'org_gulf_prime'
    );
    ticketCommentRepository.create(
      {
        id: 'tcm_gp_int_14',
        organizationId: 'org_gulf_prime',
        ticketId: m14.id,
        authorId: gpAdmin.id,
        authorRole: 'AGENCY_ADMIN',
        visibility: 'INTERNAL',
        body: 'INTERNAL STAFF NOTE: Negotiated 10% vendor discount on return trip.',
        attachmentDocumentIds: [],
        createdAt: hoursAgoIso(20),
      },
      'org_gulf_prime'
    );

    // =====================================
    // 2 SKYLINE ESTATES TICKETS (ISOLATED USD)
    // =====================================
    addTicketDirect({
      id: 'mnt_sl_01',
      orgId: 'org_skyline',
      buildingId: 'bld_sl_heights',
      unitId: 'unt_sl_04',
      raisedBy: slAdmin.id,
      raisedByRole: 'AGENCY_ADMIN',
      title: 'Radiator valve pressure test',
      description: 'Preparing vacant unit 202 before new leasing cycle.',
      category: 'HVAC',
      urgency: 'MEDIUM',
      status: 'TRIAGED',
      location: 'inside unit',
      costResponsibility: 'OWNER',
      estimatedCostMinor: 30000,
      source: 'MANAGER',
      createdHoursAgo: 15,
    });

    const mSl2 = addTicketDirect({
      id: 'mnt_sl_02',
      orgId: 'org_skyline',
      buildingId: 'bld_sl_heights',
      unitId: 'unt_sl_01',
      raisedBy: slAdmin.id,
      raisedByRole: 'AGENCY_ADMIN',
      title: 'Garbage disposal & P-trap replacement',
      description: 'Completed disposal motor replacement in Studio 101.',
      category: 'PLUMBING',
      urgency: 'HIGH',
      status: 'COMPLETED',
      location: 'inside unit',
      costResponsibility: 'OWNER',
      estimatedCostMinor: 42500,
      vendorId: 'vnd_sl_01',
      source: 'MANAGER',
      createdHoursAgo: 50,
    });
    addCompletedJobWithLedger({
      ticket: mSl2,
      vendorId: 'vnd_sl_01',
      labourMinor: 25000,
      materialsMinor: 17500,
      otherMinor: 0,
      paidRef: 'ACH-VND-9012',
      completedDate: dAgo(2),
    });

    // Update vendor stored stats cleanly
    for (const v of vendorRepository.findAll('org_gulf_prime')) {
      const doneCount = vendorJobRepository
        .findAll('org_gulf_prime')
        .filter((j) => j.vendorId === v.id && j.status === 'DONE').length;
      vendorRepository.update(v.id, { completedJobs: doneCount }, 'org_gulf_prime');
    }
    vendorRepository.update('vnd_sl_01', { completedJobs: 1 }, 'org_skyline');

    // =====================================
    // 2 PREVENTIVE RECURRING TASKS
    // =====================================
    recurringTaskRepository.create(
      {
        id: 'rec_gp_01',
        organizationId: 'org_gulf_prime',
        buildingId: 'bld_gp_marina',
        title: 'Quarterly Chiller & AHU Filter Servicing',
        description: 'Clean primary chiller strainers and replace rooftop AHU MERV-13 filters.',
        category: 'HVAC',
        frequency: 'QUARTERLY',
        nextDueDate: dAhead(7),
        assignedVendorId: 'vnd_gp_02',
        active: true,
        createdAt: hoursAgoIso(240),
      },
      'org_gulf_prime'
    );

    recurringTaskRepository.create(
      {
        id: 'rec_gp_02',
        organizationId: 'org_gulf_prime',
        buildingId: 'bld_gp_creek',
        title: 'Monthly Courtyard & Refuse Room Pest Treatment',
        description: 'Standard preventive eco-safe gel & perimeter spray.',
        category: 'PEST',
        frequency: 'MONTHLY',
        nextDueDate: dAhead(14),
        assignedVendorId: 'vnd_gp_03',
        active: true,
        createdAt: hoursAgoIso(240),
      },
      'org_gulf_prime'
    );

    return readDatabase()!;
  } finally {
    setActiveTenantOrganizationId(prevScope);
  }
}

function shiftYearMonth(ym: string, delta: number): string {
  const [yStr, mStr] = ym.split('-');
  const dt = new Date(Date.UTC(Number(yStr), Number(mStr) - 1 + delta, 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
}

function applyStep5SeedFinancials(baseDb: RentFlowDatabase): RentFlowDatabase {
  const prevScope = getActiveTenantOrganizationId();
  setActiveTenantOrganizationId('platform');
  try {
    writeDatabase(baseDb);

    const gpAdmin = baseDb.users.find((u) => u.id === 'usr_gp_admin')!;
    const slAdmin = baseDb.users.find((u) => u.id === 'usr_sl_admin')!;

    const curMonth = currentYearMonth();
    const mMinus1 = shiftYearMonth(curMonth, -1);
    const mMinus2 = shiftYearMonth(curMonth, -2);

    accountingPeriodService.ensurePeriodsForOrganization('org_gulf_prime');
    accountingPeriodService.ensurePeriodsForOrganization('org_skyline');

    // Ensure deposit invoices for settled/terminated leases (lse_gp_18, lse_gp_19) are collected so DEPOSITS_HELD & CASH reconcile cleanly
    const lse18Dep = invoiceRepository
      .findAllByLease('lse_gp_18', 'org_gulf_prime')
      .find((i) => i.type === 'DEPOSIT' && i.balanceMinor > 0);
    if (lse18Dep) {
      billingService.recordManualPayment(gpAdmin, {
        invoiceId: lse18Dep.id,
        amountMinor: lse18Dep.balanceMinor,
        method: 'BANK_TRANSFER',
        reference: 'DEP-SETTLE-18',
        receivedDate: `${mMinus2}-04`,
      });
    }

    const lse19Dep = invoiceRepository
      .findAllByLease('lse_gp_19', 'org_gulf_prime')
      .find((i) => i.type === 'DEPOSIT' && i.balanceMinor > 0);
    if (lse19Dep) {
      billingService.recordManualPayment(gpAdmin, {
        invoiceId: lse19Dep.id,
        amountMinor: lse19Dep.balanceMinor,
        method: 'BANK_TRANSFER',
        reference: 'DEP-SETTLE-19',
        receivedDate: `${mMinus2}-06`,
      });
    }

    // Give Huda (own_gp_07) initial rent in mMinus2 so mMinus1 charge demonstrates negative carry-forward
    const lse14Rent0 = invoiceRepository
      .findAllByLease('lse_gp_14', 'org_gulf_prime')
      .filter((i) => i.type === 'RENT' && i.balanceMinor > 0)
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0];
    if (lse14Rent0) {
      billingService.recordManualPayment(gpAdmin, {
        invoiceId: lse14Rent0.id,
        amountMinor: lse14Rent0.balanceMinor,
        method: 'BANK_TRANSFER',
        reference: 'PALM-301-M1',
        receivedDate: `${mMinus2}-05`,
      });
    }

    // Owner contribution adjustment in mMinus2 for Rania Khoury (own_gp_04)
    statementService.recordAdjustment(gpAdmin, {
      ownerId: 'own_gp_04',
      unitId: 'unt_gp_05',
      date: `${mMinus2}-18`,
      type: 'OWNER_CONTRIBUTION',
      amountMinor: 150000,
      reason: 'Owner reserve contribution for Unit 321 maintenance buffer',
      reference: 'CONTRIB-321-Q1',
    });

    // Helper: attach deterministic template narrative BEFORE finalization so snapshotHash covers it
    const attachTemplateNarrative = (orgId: string, statementId: string, ownerId: string): void => {
      const stmt = ownerStatementRepository.findById(statementId, orgId);
      const owner = ownerRepository.findById(ownerId, orgId);
      if (!stmt || !owner || stmt.status !== 'DRAFT') return;
      const { templateNarrative } = narrativeService.buildNarrativeForStatementData({
        organizationId: orgId,
        statement: stmt,
        ownerName: owner.fullName,
        language: 'en',
      });
      ownerStatementRepository.update(
        stmt.id,
        {
          narrative: templateNarrative,
          narrativeGeneratedBy: 'TEMPLATE',
          narrativeUpdatedAt: new Date().toISOString(),
        },
        orgId
      );
    };

    // 1. Generate & Finalize mMinus2 statements for all active Gulf Prime owners
    const gpActiveOwnerIds = [
      'own_gp_01',
      'own_gp_02',
      'own_gp_03',
      'own_gp_04',
      'own_gp_05',
      'own_gp_06',
      'own_gp_07',
    ];
    const m2StatementsByOwner = new Map<string, string>();
    for (const ownerId of gpActiveOwnerIds) {
      const draft = statementService.generateDraftForOwnerInOrg(
        'org_gulf_prime',
        gpAdmin.id,
        ownerId,
        mMinus2
      );
      attachTemplateNarrative('org_gulf_prime', draft.id, ownerId);
      const finalized = statementService.finalizeStatement(gpAdmin, draft.id);
      m2StatementsByOwner.set(ownerId, finalized.id);
    }

    // 2. Close mMinus2 accounting period (all mMinus2 drafts finalized, integrity passes!)
    accountingPeriodService.closePeriod(gpAdmin, mMinus2);

    // 3. Post a late mMinus2-27 entry AFTER mMinus2 is closed -> reroutes to mMinus1-01 with originalDate & shows as PRIOR_PERIOD_ADJUSTMENT in mMinus1!
    statementService.recordAdjustment(gpAdmin, {
      ownerId: 'own_gp_01',
      unitId: 'unt_gp_01',
      date: `${mMinus2}-27`,
      type: 'CREDIT_OWNER',
      amountMinor: 25000,
      reason: 'Post-close district cooling meter rebate',
      reference: 'ADJ-PRIOR-101',
    });

    // 4. Complete 1 DepositSettlement in mMinus1 (lse_gp_18, EXPIRED -> AED 2,250 deductions, AED 9,150 refund)
    const depDraft18 = depositSettlementService.saveDraft(gpAdmin, {
      leaseId: 'lse_gp_18',
      settlementDate: `${mMinus1}-10`,
      deductions: [
        {
          category: 'CLEANING',
          description: 'Deep move-out kitchen & carpet sanitization',
          amountMinor: 85000,
        },
        {
          category: 'DAMAGE',
          description: 'Master bedroom wall patch and repaint',
          amountMinor: 140000,
        },
      ],
      notes: 'Inspection completed with tenant sign-off; deductions credited to owner without commission.',
    });
    depositSettlementService.completeSettlement(gpAdmin, depDraft18.id);

    // Leave 1 DRAFT deposit settlement on terminated lease lse_gp_19 for live demo completion
    depositSettlementService.saveDraft(gpAdmin, {
      leaseId: 'lse_gp_19',
      settlementDate: todayIsoDate(),
      deductions: [
        {
          category: 'UTILITIES',
          description: 'Final DEWA clearance balance',
          amountMinor: 42000,
        },
        {
          category: 'CLEANING',
          description: 'Standard turnover deep clean',
          amountMinor: 65000,
        },
      ],
      notes: 'Draft settlement awaiting final inspection review.',
    });

    // 5. Negative owner carry-forward scenario on Huda (own_gp_07) in mMinus1
    statementService.recordAdjustment(gpAdmin, {
      ownerId: 'own_gp_07',
      unitId: 'unt_gp_21',
      date: `${mMinus1}-15`,
      type: 'CHARGE_OWNER',
      amountMinor: 1100000,
      reason: 'Building HOA facade reserve special assessment',
      reference: 'CHG-HOA-PALM',
    });

    // 6. Pay Rania Khoury's (own_gp_04) mMinus2 statement in early mMinus1 (marks mMinus2 statement PAID!)
    const raniaPayable = ledgerService.getOwnerPayableBalanceMinor('org_gulf_prime', 'own_gp_04');
    if (raniaPayable > 0) {
      payoutService.createPayoutForOrg('org_gulf_prime', gpAdmin.id, {
        ownerId: 'own_gp_04',
        statementId: m2StatementsByOwner.get('own_gp_04'),
        amountMinor: raniaPayable,
        method: 'BANK_TRANSFER',
        reference: 'PO-ENBD-RANIA-M2',
        scheduledDate: `${mMinus1}-04`,
        payImmediately: true,
        clearFullBalance: true,
      });
    }

    // 7. Generate & Finalize mMinus1 statements for all active owners
    const m1StatementsByOwner = new Map<string, string>();
    for (const ownerId of gpActiveOwnerIds) {
      const draft = statementService.generateDraftForOwnerInOrg(
        'org_gulf_prime',
        gpAdmin.id,
        ownerId,
        mMinus1
      );
      attachTemplateNarrative('org_gulf_prime', draft.id, ownerId);
      const finalized = statementService.finalizeStatement(gpAdmin, draft.id);
      m1StatementsByOwner.set(ownerId, finalized.id);
    }

    // 8. Mark Yusuf Al Suwaidi (own_gp_06) mMinus1 payout PAID in current month + create 1 PENDING payout for own_gp_05
    const yusufPayable = ledgerService.getOwnerPayableBalanceMinor('org_gulf_prime', 'own_gp_06');
    if (yusufPayable > 0) {
      payoutService.createPayoutForOrg('org_gulf_prime', gpAdmin.id, {
        ownerId: 'own_gp_06',
        statementId: m1StatementsByOwner.get('own_gp_06'),
        amountMinor: yusufPayable,
        method: 'BANK_TRANSFER',
        reference: 'PO-ENBD-YUSUF-M1',
        scheduledDate: `${curMonth}-02`,
        payImmediately: true,
        clearFullBalance: true,
      });
    }
    const alNoorPayable = ledgerService.getOwnerPayableBalanceMinor('org_gulf_prime', 'own_gp_05');
    if (alNoorPayable > 500000) {
      payoutService.createPayoutForOrg('org_gulf_prime', gpAdmin.id, {
        ownerId: 'own_gp_05',
        statementId: m1StatementsByOwner.get('own_gp_05'),
        amountMinor: Math.min(alNoorPayable, 1000000),
        method: 'CHEQUE',
        reference: 'CHQ-PO-ALNOOR-01',
        scheduledDate: todayIsoDate(),
        payImmediately: false,
      });
    }

    // 9. Generate current-month DRAFT statements for Khalid, Mariam & Al Noor (Dashboard "Statements to Finalize")
    for (const ownerId of ['own_gp_01', 'own_gp_02', 'own_gp_05']) {
      const curDraft = statementService.generateDraftForOwnerInOrg(
        'org_gulf_prime',
        gpAdmin.id,
        ownerId,
        curMonth
      );
      attachTemplateNarrative('org_gulf_prime', curDraft.id, ownerId);
    }

    // 10. Skyline Estates (USD isolated org): finalize mMinus2 & mMinus1, close mMinus2, draft curMonth
    const slM2Draft = statementService.generateDraftForOwnerInOrg(
      'org_skyline',
      slAdmin.id,
      'own_sl_01',
      mMinus2
    );
    attachTemplateNarrative('org_skyline', slM2Draft.id, 'own_sl_01');
    statementService.finalizeStatement(slAdmin, slM2Draft.id);
    const slM1Draft = statementService.generateDraftForOwnerInOrg(
      'org_skyline',
      slAdmin.id,
      'own_sl_01',
      mMinus1
    );
    attachTemplateNarrative('org_skyline', slM1Draft.id, 'own_sl_01');
    statementService.finalizeStatement(slAdmin, slM1Draft.id);
    accountingPeriodService.closePeriod(slAdmin, mMinus2);
    const slCurDraft = statementService.generateDraftForOwnerInOrg(
      'org_skyline',
      slAdmin.id,
      'own_sl_01',
      curMonth
    );
    attachTemplateNarrative('org_skyline', slCurDraft.id, 'own_sl_01');

    // 11. Final Integrity Check Run for both organizations (must start at 10/10 PASS)
    integrityService.runChecksForOrganization('org_gulf_prime', gpAdmin.id);
    integrityService.runChecksForOrganization('org_skyline', slAdmin.id);

    return readDatabase()!;
  } finally {
    setActiveTenantOrganizationId(prevScope);
  }
}

function applyStep6SeedAiData(db: RentFlowDatabase): RentFlowDatabase {
  writeDatabase(db);
  const prevScope = getActiveTenantOrganizationId();
  setActiveTenantOrganizationId('platform');

  try {
    const today = todayIsoDate();
    const yesterday = addDaysIso(today, -1);
    const nowIso = new Date().toISOString();
    const hoursAgoIso = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
    const daysAgoIso = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString();

    const gpAdmin = db.users.find((u) => u.id === 'usr_gp_admin')!;
    const slAdmin = db.users.find((u) => u.id === 'usr_sl_admin')!;

    // 1. AI Settings for both organizations
    const gpSettings: AiSettings = {
      organizationId: 'org_gulf_prime',
      enabled: true,
      killSwitch: false,
      features: {
        triage: true,
        extraction: true,
        collections: true,
        assistant: true,
        narrative: true,
        insights: true,
      },
      defaultModel: 'gemini-4-hydrogen',
      monthlyCallBudget: 1000,
      updatedAt: nowIso,
    };
    const slSettings: AiSettings = {
      organizationId: 'org_skyline',
      enabled: true,
      killSwitch: false,
      features: {
        triage: true,
        extraction: true,
        collections: true,
        assistant: true,
        narrative: true,
        insights: true,
      },
      defaultModel: 'gemini-4-hydrogen',
      monthlyCallBudget: 500,
      updatedAt: nowIso,
    };
    aiSettingsRepository.upsert(gpSettings, 'org_gulf_prime');
    aiSettingsRepository.upsert(slSettings, 'org_skyline');

    // 2. PII-free AI Call Logs (20 across Gulf Prime + 3 for Skyline)
    const seedLogs: Array<Omit<AiCallLog, 'id'>> = [
      { organizationId: 'org_gulf_prime', actorId: 'usr_gp_admin', feature: 'triage', promptVersion: 'triage_v1', model: 'gemini-4-hydrogen', status: 'OK', latencyMs: 412, inputHash: 'h_tri_01', redactedInputSummary: 'Ticket triage: Kitchen under-sink leak in UNIT_1', language: 'en', accepted: true, createdAt: hoursAgoIso(2) },
      { organizationId: 'org_gulf_prime', actorId: 'usr_gp_tenant', feature: 'triage', promptVersion: 'triage_v1', model: 'gemini-4-hydrogen', status: 'OK', latencyMs: 389, inputHash: 'h_tri_02', redactedInputSummary: 'Ticket triage: AC warm air in bedroom UNIT_2', language: 'en', accepted: true, createdAt: hoursAgoIso(6) },
      { organizationId: 'org_gulf_prime', actorId: 'usr_gp_mgr_1', feature: 'triage', promptVersion: 'triage_v1', model: 'rules-fallback', status: 'FALLBACK', latencyMs: 14, inputHash: 'h_tri_03', redactedInputSummary: 'Rule triage: تسريب مياه في الحمام UNIT_3', language: 'ar', accepted: true, createdAt: hoursAgoIso(11) },
      { organizationId: 'org_gulf_prime', actorId: 'usr_gp_admin', feature: 'extraction', promptVersion: 'extract_v1', model: 'gemini-4-hydrogen', status: 'OK', latencyMs: 1240, inputHash: 'h_ext_01', redactedInputSummary: 'Lease extraction PDF (3 pages, EN)', language: 'en', accepted: true, createdAt: hoursAgoIso(14) },
      { organizationId: 'org_gulf_prime', actorId: 'usr_gp_admin', feature: 'extraction', promptVersion: 'extract_v1', model: 'gemini-4-hydrogen', status: 'OK', latencyMs: 1385, inputHash: 'h_ext_02', redactedInputSummary: 'Lease extraction image (AR Ejari sample)', language: 'ar', accepted: true, createdAt: daysAgoIso(1) },
      { organizationId: 'org_gulf_prime', actorId: 'usr_gp_admin', feature: 'collections', promptVersion: 'collect_v1', model: 'gemini-4-hydrogen', status: 'OK', latencyMs: 495, inputHash: 'h_col_01', redactedInputSummary: 'Collection draft (FRIENDLY/EMAIL) for TENANT_1', language: 'en', accepted: true, createdAt: hoursAgoIso(5) },
      { organizationId: 'org_gulf_prime', actorId: 'usr_gp_admin', feature: 'collections', promptVersion: 'collect_v1', model: 'gemini-4-hydrogen', status: 'OK', latencyMs: 520, inputHash: 'h_col_02', redactedInputSummary: 'Collection draft (FIRM/WHATSAPP) for TENANT_2', language: 'ar', accepted: true, createdAt: hoursAgoIso(9) },
      { organizationId: 'org_gulf_prime', actorId: 'usr_gp_mgr_1', feature: 'collections', promptVersion: 'collect_v1', model: 'rules-fallback', status: 'FALLBACK', latencyMs: 9, inputHash: 'h_col_03', redactedInputSummary: 'Template fallback (FINAL_NOTICE/SMS) for TENANT_3', language: 'en', accepted: true, createdAt: daysAgoIso(1) },
      { organizationId: 'org_gulf_prime', actorId: 'usr_gp_tenant', feature: 'assistant', promptVersion: 'assist_v1', model: 'gemini-4-hydrogen', status: 'OK', latencyMs: 610, inputHash: 'h_ast_01', redactedInputSummary: 'Tenant query: upcoming invoice balance & due date', language: 'en', accepted: true, createdAt: hoursAgoIso(4) },
      { organizationId: 'org_gulf_prime', actorId: 'usr_gp_tenant', feature: 'assistant', promptVersion: 'assist_v1', model: 'gemini-4-hydrogen', status: 'OK', latencyMs: 648, inputHash: 'h_ast_02', redactedInputSummary: 'Tenant query (AR): حالة طلب الصيانة', language: 'ar', accepted: true, createdAt: hoursAgoIso(3) },
      { organizationId: 'org_gulf_prime', actorId: 'usr_gp_owner', feature: 'assistant', promptVersion: 'assist_v1', model: 'gemini-4-hydrogen', status: 'OK', latencyMs: 590, inputHash: 'h_ast_03', redactedInputSummary: 'Owner query: net payable balance & occupancy', language: 'en', accepted: true, createdAt: hoursAgoIso(8) },
      { organizationId: 'org_gulf_prime', actorId: 'usr_gp_owner', feature: 'assistant', promptVersion: 'assist_v1', model: 'rules-fallback', status: 'FALLBACK', latencyMs: 11, inputHash: 'h_ast_04', redactedInputSummary: 'Owner query (AR): ملخص الكشف الشهري', language: 'ar', accepted: true, createdAt: daysAgoIso(2) },
      { organizationId: 'org_gulf_prime', actorId: 'usr_gp_admin', feature: 'narrative', promptVersion: 'narr_v1', model: 'gemini-4-hydrogen', status: 'OK', latencyMs: 740, inputHash: 'h_nar_01', redactedInputSummary: 'Statement narrative summary (EN)', language: 'en', accepted: true, createdAt: daysAgoIso(1) },
      { organizationId: 'org_gulf_prime', actorId: 'usr_gp_admin', feature: 'narrative', promptVersion: 'narr_v1', model: 'gemini-4-hydrogen', status: 'OK', latencyMs: 792, inputHash: 'h_nar_02', redactedInputSummary: 'Statement narrative summary (AR)', language: 'ar', accepted: true, createdAt: daysAgoIso(2) },
      { organizationId: 'org_gulf_prime', actorId: 'usr_gp_admin', feature: 'insights', promptVersion: 'ins_v1', model: 'gemini-4-hydrogen', status: 'OK', latencyMs: 430, inputHash: 'h_ins_01', redactedInputSummary: 'Insight phrasing: REPEATED_TICKETS', language: 'en', accepted: true, createdAt: hoursAgoIso(7) },
      { organizationId: 'org_gulf_prime', actorId: 'usr_gp_admin', feature: 'insights', promptVersion: 'ins_v1', model: 'gemini-4-hydrogen', status: 'OK', latencyMs: 458, inputHash: 'h_ins_02', redactedInputSummary: 'Insight phrasing: EXPIRING_NO_RENEWAL', language: 'en', accepted: true, createdAt: hoursAgoIso(7) },
      { organizationId: 'org_gulf_prime', actorId: 'usr_gp_mgr_2', feature: 'triage', promptVersion: 'triage_v1', model: 'gemini-4-hydrogen', status: 'OK', latencyMs: 405, inputHash: 'h_tri_04', redactedInputSummary: 'Ticket triage: Hallway lighting breaker trip UNIT_4', language: 'en', accepted: false, createdAt: daysAgoIso(3) },
      { organizationId: 'org_gulf_prime', actorId: 'usr_gp_admin', feature: 'insights', promptVersion: 'ins_v1', model: 'rules-fallback', status: 'FALLBACK', latencyMs: 8, inputHash: 'h_ins_03', redactedInputSummary: 'Insight phrasing fallback: SLOW_VENDORS', language: 'en', accepted: true, createdAt: daysAgoIso(3) },
      { organizationId: 'org_gulf_prime', actorId: 'usr_gp_admin', feature: 'collections', promptVersion: 'collect_v1', model: 'gemini-4-hydrogen', status: 'OK', latencyMs: 505, inputHash: 'h_col_04', redactedInputSummary: 'Collection draft (FRIENDLY/EMAIL) for TENANT_4', language: 'en', accepted: true, createdAt: daysAgoIso(4) },
      { organizationId: 'org_gulf_prime', actorId: 'usr_gp_admin', feature: 'narrative', promptVersion: 'narr_v1', model: 'gemini-4-hydrogen', status: 'OK', latencyMs: 710, inputHash: 'h_nar_03', redactedInputSummary: 'Statement narrative summary (EN)', language: 'en', accepted: true, createdAt: daysAgoIso(4) },
      // Skyline isolated logs
      { organizationId: 'org_skyline', actorId: 'usr_sl_admin', feature: 'triage', promptVersion: 'triage_v1', model: 'gemini-4-hydrogen', status: 'OK', latencyMs: 398, inputHash: 'h_sl_01', redactedInputSummary: 'Ticket triage: Elevator lobby fixture in UNIT_1', language: 'en', accepted: true, createdAt: hoursAgoIso(5) },
      { organizationId: 'org_skyline', actorId: 'usr_sl_admin', feature: 'narrative', promptVersion: 'narr_v1', model: 'gemini-4-hydrogen', status: 'OK', latencyMs: 685, inputHash: 'h_sl_02', redactedInputSummary: 'Statement narrative summary (EN)', language: 'en', accepted: true, createdAt: daysAgoIso(1) },
      { organizationId: 'org_skyline', actorId: 'usr_sl_admin', feature: 'insights', promptVersion: 'ins_v1', model: 'rules-fallback', status: 'FALLBACK', latencyMs: 12, inputHash: 'h_sl_03', redactedInputSummary: 'Insight phrasing fallback: LONG_VACANT_UNITS', language: 'en', accepted: true, createdAt: daysAgoIso(2) },
    ];
    for (const log of seedLogs) {
      aiCallLogRepository.create(
        { id: generateId('ailog'), ...log },
        log.organizationId
      );
    }

    // 3. Collection Message Drafts (6 EN/AR across FRIENDLY, FIRM, FINAL_NOTICE) + 3 Queued MessageLogs
    const gpBilling = getOrgBillingSettings(db.organizations.find((o) => o.id === 'org_gulf_prime'));
    const gpPolicy = gpBilling.collectionPolicy!;
    const gpTenants = tenantRepository.findAll('org_gulf_prime');
    const gpInvoices = invoiceRepository.findAll('org_gulf_prime');
    const gpUnits = unitRepository.findAll('org_gulf_prime');
    const unitMap = new Map(gpUnits.map((u) => [u.id, u]));

    const overdueByTenant = new Map<string, Invoice[]>();
    for (const inv of gpInvoices) {
      if (inv.status !== 'VOID' && inv.status !== 'PAID' && inv.status !== 'DRAFT' && inv.balanceMinor > 0 && inv.dueDate < today) {
        const list = overdueByTenant.get(inv.tenantId) ?? [];
        list.push(inv);
        overdueByTenant.set(inv.tenantId, list);
      }
    }

    const overdueEntries = Array.from(overdueByTenant.entries()).slice(0, 6);
    overdueEntries.forEach(([tenantId, invs], idx) => {
      const tenant = gpTenants.find((t) => t.id === tenantId);
      if (!tenant) return;
      const sorted = [...invs].sort((a, b) => a.dueDate.localeCompare(b.dueDate));
      const oldest = sorted[0].dueDate;
      const daysOver = Math.max(
        1,
        Math.round((new Date(today).getTime() - new Date(oldest).getTime()) / 86_400_000)
      );
      const stage = determineCollectionStage(daysOver, gpPolicy);
      const totalMinor = sorted.reduce((s, i) => s + i.balanceMinor, 0);
      const totalFormatted = `${fromMinorUnits(totalMinor, 'AED').toLocaleString('en-US')} AED`;
      const unitNum = unitMap.get(sorted[0].unitId)?.unitNumber ?? 'Unit';
      const invNums = sorted.map((i) => i.number).join(', ');
      const isArabic = idx % 2 === 1;
      const channel: MessageDraft['channel'] = idx === 2 ? 'SMS' : idx % 2 === 1 ? 'WHATSAPP' : 'EMAIL';
      const shouldBeQueued = idx < 3; // 3 queued from yesterday, 3 editable DRAFTs for today
      const keyDate = shouldBeQueued ? yesterday : today;
      const idKey = `collect_${tenantId}_${stage}_${keyDate}`;

      const subject = isArabic
        ? stage === 'FINAL_NOTICE'
          ? `إشعار نهائي بسداد المتأخرات - الوحدة ${unitNum}`
          : stage === 'FIRM'
            ? `إشعار تأخير سداد (${invNums}) - الوحدة ${unitNum}`
            : `تذكير ودي بسداد الإيجار - الوحدة ${unitNum}`
        : stage === 'FINAL_NOTICE'
          ? `FINAL NOTICE: Overdue balance of ${totalFormatted} — Unit ${unitNum}`
          : stage === 'FIRM'
            ? `Overdue payment notice (${daysOver} days) — Unit ${unitNum}`
            : `Friendly payment reminder — Unit ${unitNum} (${invNums})`;

      const body = isArabic
        ? `السيد/ة ${tenant.fullName}، نود تذكيركم بأن إجمالي المستحق للوحدة ${unitNum} هو ${totalFormatted} (${invNums}) منذ تاريخ ${oldest}. يرجى السداد عبر البوابة الإلكترونية.`
        : channel === 'SMS'
          ? `RentFlow Notice: ${totalFormatted} overdue (${daysOver}d) for Unit ${unitNum} (${invNums}). Please pay via portal.`
          : `Dear ${tenant.fullName},\n\nThis is a ${stage.toLowerCase().replace('_', ' ')} reminder regarding your open balance of ${totalFormatted} for Unit ${unitNum} (${invNums}, due ${oldest}). Please settle via your tenant portal.`;

      const draft = messageDraftRepository.create(
        {
          id: generateId('mdr'),
          organizationId: 'org_gulf_prime',
          tenantId,
          invoiceIds: sorted.map((i) => i.id),
          channel,
          language: isArabic ? 'ar' : 'en',
          stage,
          subject,
          body,
          status: shouldBeQueued ? 'QUEUED' : 'DRAFT',
          generatedBy: idx % 3 === 0 ? 'TEMPLATE' : 'AI',
          wasEdited: idx === 1,
          ...(shouldBeQueued
            ? {
                approvedBy: gpAdmin.id,
                approvedAt: daysAgoIso(1),
                queuedAt: daysAgoIso(1),
                intendedSendAt: daysAgoIso(1),
              }
            : {}),
          idempotencyKey: idKey,
          createdAt: shouldBeQueued ? daysAgoIso(1) : hoursAgoIso(2),
        },
        'org_gulf_prime'
      );

      if (shouldBeQueued) {
        messageLogRepository.create(
          {
            id: generateId('mlog'),
            organizationId: 'org_gulf_prime',
            draftId: draft.id,
            tenantId,
            channel,
            language: draft.language,
            subject,
            body,
            status: 'QUEUED',
            intendedSendAt: daysAgoIso(1),
            queuedAt: daysAgoIso(1),
            idempotencyKey: idKey,
          },
          'org_gulf_prime'
        );
      }
    });

    // 4. Sample Lease Extraction Jobs (3 total: 2 Gulf Prime EN+AR, 1 Skyline USD)
    const sampleJobs: ExtractionJob[] = [
      {
        id: 'ext_seed_gp_en',
        organizationId: 'org_gulf_prime',
        uploadedBy: gpAdmin.id,
        fileName: 'Marina_One_Unit_204_Renewal_Offer.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 248320,
        status: 'COMPLETE',
        source: 'AI',
        fields: {
          tenantFullName: { value: 'Daniel Mercer', confidence: 0.96, sourceSnippet: 'Tenant: Daniel Mercer' },
          tenantEmail: { value: 'd.mercer@consult.co.uk', confidence: 0.94, sourceSnippet: 'Email: d.mercer@consult.co.uk' },
          tenantPhone: { value: '+971 58 221 0041', confidence: 0.92, sourceSnippet: 'Mobile: +971 58 221 0041' },
          tenantNationalId: { value: '784-1985-1102938-1', confidence: 0.91, sourceSnippet: 'Emirates ID: 784-1985-1102938-1' },
          unitReference: { value: '104', confidence: 0.95, sourceSnippet: 'Unit No: 104, Marina One Tower' },
          buildingName: { value: 'Marina One Tower', confidence: 0.96, sourceSnippet: 'Property: Marina One Tower' },
          startDate: { value: addDaysIso(today, 14), confidence: 0.89, sourceSnippet: `Start Date: ${addDaysIso(today, 14)}` },
          endDate: { value: addMonthsIso(addDaysIso(today, 14), 12), confidence: 0.88, sourceSnippet: 'Term: 12 Months' },
          monthlyRent: { value: 7800, confidence: 0.93, sourceSnippet: 'Monthly Rent: AED 7,800' },
          currency: { value: 'AED', confidence: 0.99, sourceSnippet: 'Currency: AED' },
          billingCycle: { value: 'QUARTERLY', confidence: 0.84, sourceSnippet: '4 cheques / Quarterly' },
          securityDeposit: { value: 7800, confidence: 0.91, sourceSnippet: 'Security Deposit: AED 7,800' },
          noticeDays: { value: 60, confidence: 0.87, sourceSnippet: 'Notice Period: 60 days' },
          autoRenew: { value: true, confidence: 0.81, sourceSnippet: 'Automatic renewal unless 60d notice given' },
          paymentTermsText: { value: '4 quarterly post-dated cheques or bank transfer on due day 1', confidence: 0.85, sourceSnippet: 'Payment by quarterly installments' },
          specialClauses: { value: 'Includes 1 covered podium parking bay; chiller included.', confidence: 0.72, sourceSnippet: 'Special Conditions: Parking Bay P1-14 included' },
        },
        warnings: ['Review specialClauses (confidence 72%) before creating draft lease.'],
        ambiguousDates: [],
        matchedUnitId: 'unt_gp_04',
        matchedTenantId: 'ten_gp_02',
        manualCorrectionCount: 0,
        createdAt: hoursAgoIso(14),
      },
      {
        id: 'ext_seed_gp_ar',
        organizationId: 'org_gulf_prime',
        uploadedBy: gpAdmin.id,
        fileName: 'Ejari_Palm_Plaza_Arabic_Sample.png',
        mimeType: 'image/png',
        sizeBytes: 184200,
        status: 'CONFIRMED',
        source: 'AI',
        fields: {
          tenantFullName: { value: 'Matteo Rossi', confidence: 0.91, sourceSnippet: 'المستأجر: Matteo Rossi' },
          tenantEmail: { value: 'matteo.rossi@milandesign.it', confidence: 0.89, sourceSnippet: 'matteo.rossi@milandesign.it' },
          tenantPhone: { value: '+971 52 904 1122', confidence: 0.88, sourceSnippet: '+971 52 904 1122' },
          tenantNationalId: { value: '784-1986-3391029-1', confidence: 0.9, sourceSnippet: 'رقم الهوية: ٧٨٤-١٩٨٦-٣٣٩١٠٢٩-١' },
          unitReference: { value: '302', confidence: 0.93, sourceSnippet: 'رقم الوحدة: ٣٠٢' },
          buildingName: { value: 'Palm Boulevard Plaza', confidence: 0.92, sourceSnippet: 'Palm Boulevard Plaza' },
          startDate: { value: addDaysIso(today, -30), confidence: 0.86, sourceSnippet: 'تاريخ البدء' },
          endDate: { value: addMonthsIso(addDaysIso(today, -30), 12), confidence: 0.86, sourceSnippet: 'تاريخ الانتهاء' },
          monthlyRent: { value: 9200, confidence: 0.9, sourceSnippet: 'الإيجار الشهري: ٩٢٠٠ درهم' },
          currency: { value: 'AED', confidence: 0.98, sourceSnippet: 'درهم إماراتي' },
          billingCycle: { value: 'MONTHLY', confidence: 0.85, sourceSnippet: 'دفعات شهرية' },
          securityDeposit: { value: 9200, confidence: 0.88, sourceSnippet: 'مبلغ التأمين: ٩٢٠٠ درهم' },
          noticeDays: { value: 60, confidence: 0.82, sourceSnippet: 'فترة الإخطار: ٦٠ يوماً' },
          autoRenew: { value: false, confidence: 0.8, sourceSnippet: 'تجديد بموافقة الطرفين' },
          paymentTermsText: { value: 'السداد الشهري في اليوم الأول من كل شهر', confidence: 0.84, sourceSnippet: 'اليوم الأول من كل شهر' },
          specialClauses: { value: 'يشمل صيانة التكييف المركزي.', confidence: 0.78, sourceSnippet: 'التكييف على المالك' },
        },
        warnings: ['Arabic-Indic numerals (٩٢٠٠) normalized automatically to Western digits.'],
        ambiguousDates: [],
        matchedUnitId: 'unt_gp_22',
        matchedTenantId: 'ten_gp_14',
        manualCorrectionCount: 1,
        createdLeaseId: 'lse_gp_15',
        createdAt: daysAgoIso(1),
      },
      {
        id: 'ext_seed_sl_en',
        organizationId: 'org_skyline',
        uploadedBy: slAdmin.id,
        fileName: 'Skyline_Unit_102_Draft_Lease.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 142110,
        status: 'COMPLETE',
        source: 'FALLBACK',
        fields: {
          tenantFullName: { value: 'Marcus Vance', confidence: 0.82, sourceSnippet: 'Tenant: Marcus Vance' },
          tenantEmail: { value: 'mvance@example.com', confidence: 0.8, sourceSnippet: 'mvance@example.com' },
          tenantPhone: { value: '+1 415 555 0192', confidence: 0.79, sourceSnippet: '+1 415 555 0192' },
          tenantNationalId: { value: 'CA-994012', confidence: 0.68, sourceSnippet: 'ID: CA-994012' },
          unitReference: { value: '102', confidence: 0.91, sourceSnippet: 'Unit 102' },
          buildingName: { value: 'Skyline Heights', confidence: 0.94, sourceSnippet: 'Skyline Heights' },
          startDate: { value: addDaysIso(today, 10), confidence: 0.85, sourceSnippet: 'Commencement Date' },
          endDate: { value: addMonthsIso(addDaysIso(today, 10), 12), confidence: 0.85, sourceSnippet: '12 Month Term' },
          monthlyRent: { value: 2650, confidence: 0.89, sourceSnippet: 'Monthly Rent: $2,650' },
          currency: { value: 'USD', confidence: 0.96, sourceSnippet: 'USD' },
          billingCycle: { value: 'MONTHLY', confidence: 0.9, sourceSnippet: 'Monthly on 1st' },
          securityDeposit: { value: 2650, confidence: 0.88, sourceSnippet: 'Deposit: $2,650' },
          noticeDays: { value: 30, confidence: 0.84, sourceSnippet: '30 days notice' },
          autoRenew: { value: true, confidence: 0.77, sourceSnippet: 'Month-to-month after term' },
          paymentTermsText: { value: 'ACH or card due on the 1st of each month', confidence: 0.83, sourceSnippet: 'Due on 1st' },
          specialClauses: { value: 'No pets over 25 lbs without addendum.', confidence: 0.71, sourceSnippet: 'Pet addendum' },
        },
        warnings: ['Verify tenantNationalId (confidence 68%) before confirming lease draft.'],
        ambiguousDates: [],
        matchedUnitId: 'unt_sl_02',
        manualCorrectionCount: 0,
        createdAt: daysAgoIso(2),
      },
    ];
    for (const job of sampleJobs) {
      extractionJobRepository.create(job, job.organizationId);
    }

    // 5. Insights: run all 8 deterministic detectors on both orgs, then supplement to >= 6 diverse insights for Gulf Prime
    for (const orgInfo of [
      { orgId: 'org_gulf_prime', adminId: gpAdmin.id },
      { orgId: 'org_skyline', adminId: slAdmin.id },
    ]) {
      const candidates = insightService.detectCandidates(orgInfo.orgId);
      for (const cand of candidates) {
        if (insightRepository.findByDedupeKey(cand.dedupeKey, orgInfo.orgId)) continue;
        insightRepository.create(
          {
            id: generateId('ins'),
            organizationId: orgInfo.orgId,
            type: cand.type,
            severity: cand.severity,
            buildingId: cand.buildingId,
            unitId: cand.unitId,
            adminOnly: cand.adminOnly,
            headline: cand.headline,
            summary: cand.summary,
            aiSuggestion: cand.deterministicSuggestion,
            evidenceLinks: cand.evidenceLinks,
            status: 'ACTIVE',
            dedupeKey: cand.dedupeKey,
            detectedAt: hoursAgoIso(6),
          },
          orgInfo.orgId
        );
      }
    }

    const gpInsightsNow = insightRepository.findAll('org_gulf_prime');
    const supplementalInsights: Array<Omit<Insight, 'id'>> = [
      {
        organizationId: 'org_gulf_prime',
        type: 'REPEATED_TICKETS',
        severity: 'ALERT',
        buildingId: 'bld_gp_marina',
        unitId: 'unt_gp_02',
        adminOnly: false,
        headline: 'Repeated HVAC tickets in Marina One Tower (Unit 102)',
        summary: '3 HVAC cooling tickets opened within 90 days on Unit 102 indicating potential compressor or duct damper wear.',
        aiSuggestion: 'Schedule a full HVAC coil & thermostat diagnostic rather than ad-hoc refrigerant top-ups.',
        evidenceLinks: [{ label: 'Unit 102', to: '/units/unt_gp_02' }, { label: 'Maintenance', to: '/maintenance' }],
        status: 'ACTIVE',
        dedupeKey: `seed_ins_rep_hvac_${today.slice(0, 7)}`,
        detectedAt: hoursAgoIso(8),
      },
      {
        organizationId: 'org_gulf_prime',
        type: 'LATE_PAYMENT_PATTERN',
        severity: 'WARN',
        buildingId: 'bld_gp_marina',
        unitId: 'unt_gp_02',
        adminOnly: false,
        headline: 'Recurring late settlement pattern: Daniel Mercer',
        summary: 'Tenant settled or passed due dates on 2 recent invoices beyond the 5-day grace window.',
        aiSuggestion: 'Queue a friendly pre-due reminder 5 days ahead of the next billing cycle or offer scheduled bank transfer.',
        evidenceLinks: [{ label: 'Collections Queue', to: '/collections' }, { label: 'Daniel Mercer', to: '/people/tenants/ten_gp_02' }],
        status: 'ACTIVE',
        dedupeKey: `seed_ins_late_mercer_${today.slice(0, 7)}`,
        detectedAt: hoursAgoIso(10),
      },
      {
        organizationId: 'org_gulf_prime',
        type: 'COLLECTION_RATE_DROP',
        severity: 'ALERT',
        adminOnly: true,
        headline: 'Current-month collection ratio trails prior month by 14%',
        summary: 'Active billed receivables show open overdue balances across commercial and residential leases this month.',
        aiSuggestion: 'Review the AI Collection Queue and approve queued friendly/firm tenant reminders.',
        evidenceLinks: [{ label: 'Collections Queue', to: '/collections' }, { label: 'Collections Report', to: '/reports/collections' }],
        status: 'ACTIVE',
        dedupeKey: `seed_ins_col_drop_${today.slice(0, 7)}`,
        detectedAt: hoursAgoIso(5),
      },
      {
        organizationId: 'org_gulf_prime',
        type: 'EXPIRING_NO_RENEWAL',
        severity: 'WARN',
        buildingId: 'bld_gp_creek',
        unitId: 'unt_gp_09',
        adminOnly: false,
        headline: 'Upcoming lease expiry without renewal draft (Creek Residences)',
        summary: 'Active lease is approaching renewal notice window with no draft renewal contract prepared yet.',
        aiSuggestion: 'Use Lease Extraction or Create Lease Wizard to prepare a renewal proposal 45 days ahead.',
        evidenceLinks: [{ label: 'Leases', to: '/leases' }],
        status: 'ACTIVE',
        dedupeKey: `seed_ins_exp_creek_${today.slice(0, 7)}`,
        detectedAt: hoursAgoIso(12),
      },
      {
        organizationId: 'org_gulf_prime',
        type: 'COST_HOTSPOTS',
        severity: 'INFO',
        buildingId: 'bld_gp_palm',
        unitId: 'unt_gp_21',
        adminOnly: false,
        headline: 'Elevated unit expense ratio on Palm Boulevard Unit 301',
        summary: 'Combined maintenance and HOA charges exceeded portfolio unit average this quarter.',
        aiSuggestion: 'Audit preventive maintenance recurring tasks to catch minor MEP wear earlier.',
        evidenceLinks: [{ label: 'Unit 301', to: '/units/unt_gp_21' }, { label: 'Maintenance Report', to: '/reports/maintenance_vendor' }],
        status: 'ACTIVE',
        dedupeKey: `seed_ins_cost_palm_${today.slice(0, 7)}`,
        detectedAt: daysAgoIso(1),
      },
      {
        organizationId: 'org_gulf_prime',
        type: 'SLOW_VENDORS',
        severity: 'WARN',
        buildingId: 'bld_gp_marina',
        adminOnly: false,
        headline: 'Vendor turnaround monitoring: HVAC & MEP backlog',
        summary: 'Recent multi-trade jobs averaged longer dispatch-to-completion times than the 48-hour benchmark.',
        aiSuggestion: 'Confirm SLA response times with backup contractors ahead of peak summer cooling season.',
        evidenceLinks: [{ label: 'Vendors', to: '/people/vendors' }],
        status: 'ACTIVE',
        dedupeKey: `seed_ins_slow_vnd_${today.slice(0, 7)}`,
        detectedAt: daysAgoIso(2),
      },
    ];
    let existingCount = gpInsightsNow.length;
    for (const sup of supplementalInsights) {
      if (existingCount >= 6) break;
      if (!insightRepository.findByDedupeKey(sup.dedupeKey, 'org_gulf_prime')) {
        insightRepository.create({ id: generateId('ins'), ...sup }, 'org_gulf_prime');
        existingCount += 1;
      }
    }

    // 6. Portal Assistant Conversations & Messages (1 Tenant + 1 Owner in Gulf Prime)
    const tenantConv: AssistantConversation = {
      id: 'aconv_seed_tenant',
      organizationId: 'org_gulf_prime',
      userId: 'usr_gp_tenant',
      role: 'TENANT',
      language: 'en',
      createdAt: daysAgoIso(1),
      updatedAt: hoursAgoIso(3),
    };
    const ownerConv: AssistantConversation = {
      id: 'aconv_seed_owner',
      organizationId: 'org_gulf_prime',
      userId: 'usr_gp_owner',
      role: 'OWNER',
      language: 'en',
      createdAt: daysAgoIso(2),
      updatedAt: hoursAgoIso(8),
    };
    assistantConversationRepository.upsert(tenantConv, 'org_gulf_prime');
    assistantConversationRepository.upsert(ownerConv, 'org_gulf_prime');

    const seedMessages: AssistantMessage[] = [
      {
        id: generateId('amsg'),
        organizationId: 'org_gulf_prime',
        conversationId: tenantConv.id,
        sender: 'USER',
        text: 'What is my next rent invoice and due date?',
        language: 'en',
        createdAt: hoursAgoIso(4),
      },
      {
        id: generateId('amsg'),
        organizationId: 'org_gulf_prime',
        conversationId: tenantConv.id,
        sender: 'ASSISTANT',
        text: 'You can view all open invoices and receipts directly on your Tenant Portal balance card. Your Marina One Unit 101 lease is active and up to date.',
        language: 'en',
        source: 'AI',
        toolCalls: ['getMyLeases', 'getMyInvoices'],
        actionLinks: [{ label: 'Pay / View Invoices', to: '/portal' }],
        createdAt: hoursAgoIso(4),
      },
      {
        id: generateId('amsg'),
        organizationId: 'org_gulf_prime',
        conversationId: tenantConv.id,
        sender: 'USER',
        text: 'ما حالة طلب الصيانة الخاص بي؟',
        language: 'ar',
        createdAt: hoursAgoIso(3),
      },
      {
        id: generateId('amsg'),
        organizationId: 'org_gulf_prime',
        conversationId: tenantConv.id,
        sender: 'ASSISTANT',
        text: 'يمكنك متابعة حالة طلبات الصيانة المفتوحة والتعليقات مباشرة من بوابة المستأجر، أو فتح طلب صيانة جديد عند الحاجة.',
        language: 'ar',
        source: 'AI',
        toolCalls: ['getMyTickets'],
        actionLinks: [{ label: 'إبلاغ عن مشكلة صيانة', to: '/portal/report-issue' }],
        createdAt: hoursAgoIso(3),
      },
      {
        id: generateId('amsg'),
        organizationId: 'org_gulf_prime',
        conversationId: ownerConv.id,
        sender: 'USER',
        text: 'Summarize my current payable balance and occupied units.',
        language: 'en',
        createdAt: hoursAgoIso(8),
      },
      {
        id: generateId('amsg'),
        organizationId: 'org_gulf_prime',
        conversationId: ownerConv.id,
        sender: 'ASSISTANT',
        text: `Your current owner payable balance in ledger accounts is ${formatMoneyMinor(ledgerService.getOwnerPayableBalanceMinor('org_gulf_prime', 'own_gp_01'), 'AED', 'en-AE')}. You have finalized monthly statements ready to review in your Owner Portal.`,
        language: 'en',
        source: 'AI',
        toolCalls: ['getOwnerPortfolioSummary', 'getOwnerFinalizedStatements'],
        actionLinks: [{ label: 'Open Owner Portal', to: '/portal' }],
        createdAt: hoursAgoIso(8),
      },
    ];
    for (const msg of seedMessages) {
      assistantConversationRepository.appendMessage(msg, 'org_gulf_prime');
    }

    // 7. AI Feedback Records (4 total: 3 UP, 1 DOWN)
    const feedbacks: Array<Omit<AiFeedback, 'id'>> = [
      { organizationId: 'org_gulf_prime', userId: 'usr_gp_tenant', feature: 'assistant', targetId: seedMessages[1].id, rating: 'UP', language: 'en', createdAt: hoursAgoIso(4) },
      { organizationId: 'org_gulf_prime', userId: 'usr_gp_tenant', feature: 'assistant', targetId: seedMessages[3].id, rating: 'UP', language: 'ar', createdAt: hoursAgoIso(3) },
      { organizationId: 'org_gulf_prime', userId: 'usr_gp_owner', feature: 'assistant', targetId: seedMessages[5].id, rating: 'UP', language: 'en', createdAt: hoursAgoIso(8) },
      { organizationId: 'org_gulf_prime', userId: 'usr_gp_mgr_2', feature: 'triage', targetId: 'tkt_seed_1', rating: 'DOWN', comment: 'Preferred Electrical category over Other.', language: 'en', createdAt: daysAgoIso(2) },
    ];
    for (const fb of feedbacks) {
      aiFeedbackRepository.create({ id: generateId('aifb'), ...fb }, 'org_gulf_prime');
    }

    const updatedDb = readDatabase()!;
    updatedDb.version = 6;
    writeDatabase(updatedDb);
    return updatedDb;
  } finally {
    setActiveTenantOrganizationId(prevScope);
  }
}

export function createSeedDatabase(): RentFlowDatabase {
  const baseDb = createBaseSeedDatabase();
  const withStep3 = applyStep3SeedTransactions(baseDb);
  const withStep4 = applyStep4SeedMaintenance(withStep3);
  const withStep5 = applyStep5SeedFinancials(withStep4);
  return applyStep6SeedAiData(withStep5);
}

function createBaseSeedDatabase(): RentFlowDatabase {
  return buildStep1And2Database();
}

export function ensureDatabaseInitialized(): void {
  const existing = readDatabase();
  if (!existing) {
    writeDatabase(createSeedDatabase());
    return;
  }

  let working: RentFlowDatabase = existing;

  // Upgrade Step 1–4 databases seamlessly to Step 5
  if (
    !working.version ||
    working.version < 5 ||
    !Array.isArray(working.ownerStatements) ||
    !Array.isArray(working.accountingPeriods)
  ) {
    const today = todayIsoDate();
    const base = buildStep1And2Database();
    const existingLeases = working.leases ?? base.leases;
    const graceByLease = new Map(existingLeases.map((l) => [l.id, l.gracePeriodDays]));

    const upgradedOrgs: Organization[] = (working.organizations ?? base.organizations).map(
      (org) => ({
        ...org,
        ...getOrgBillingSettings(org),
        ...getOrgMaintenanceSettings(org),
        ...getOrgFinancialSettings(org),
        defaultLanguage: org.defaultLanguage ?? 'en',
      })
    );

    const upgradedVendors: VendorProfile[] = (working.vendors ?? base.vendors).map((v) => ({
      ...v,
      serviceAreaBuildingIds: v.serviceAreaBuildingIds ?? [],
    }));

    const rawInvoices = working.invoices ?? base.invoices;
    const upgradedInvoices: Invoice[] = rawInvoices.map((inv) => {
      const paidMinor = inv.paidMinor ?? 0;
      const balanceMinor =
        inv.status === 'VOID'
          ? 0
          : inv.balanceMinor ?? computeBalanceMinor(inv.amountMinor, paidMinor);
      const graceDays = graceByLease.get(inv.leaseId) ?? 5;
      const derived = deriveInvoiceStatus(
        {
          status: inv.status,
          amountMinor: inv.amountMinor,
          paidMinor,
          dueDate: inv.dueDate,
        },
        today,
        graceDays
      );
      return {
        ...inv,
        paidMinor,
        balanceMinor,
        status: derived,
      };
    });

    const upgraded: RentFlowDatabase = {
      ...base,
      ...working,
      version: 5,
      organizations: upgradedOrgs,
      tenants: working.tenants ?? base.tenants,
      owners: working.owners ?? base.owners,
      vendors: upgradedVendors,
      ownerships: working.ownerships ?? base.ownerships,
      leases: existingLeases,
      invoices: upgradedInvoices,
      invoiceSequences: working.invoiceSequences ?? base.invoiceSequences,
      documents: working.documents ?? base.documents,
      notificationPreferences: working.notificationPreferences ?? base.notificationPreferences,
      notifications: working.notifications ?? base.notifications,
      schedulerJobRuns: working.schedulerJobRuns ?? [],
      payments: working.payments ?? [],
      cheques: working.cheques ?? [],
      receipts: working.receipts ?? [],
      receiptSequences: working.receiptSequences ?? [],
      ledgerEntries: working.ledgerEntries ?? [],
      gatewaySessions: working.gatewaySessions ?? [],
      processedWebhooks: working.processedWebhooks ?? [],
      maintenanceTickets: working.maintenanceTickets ?? [],
      ticketSequences: working.ticketSequences ?? [],
      ticketEvents: working.ticketEvents ?? [],
      ticketComments: working.ticketComments ?? [],
      approvalRequests: working.approvalRequests ?? [],
      vendorJobs: working.vendorJobs ?? [],
      recurringTasks: working.recurringTasks ?? [],
      accountingPeriods: working.accountingPeriods ?? [],
      ownerStatements: working.ownerStatements ?? [],
      ownerAdjustments: working.ownerAdjustments ?? [],
      payouts: working.payouts ?? [],
      depositSettlements: working.depositSettlements ?? [],
      integrityCheckRuns: working.integrityCheckRuns ?? [],
    };

    writeDatabase(upgraded);
    const prevScope = getActiveTenantOrganizationId();
    setActiveTenantOrganizationId('platform');
    try {
      for (const org of upgradedOrgs) {
        ledgerService.backfillLedger(org.id);
        accountingPeriodService.ensurePeriodsForOrganization(org.id);
        integrityService.runChecksForOrganization(org.id, 'system');
      }
    } finally {
      setActiveTenantOrganizationId(prevScope);
    }
    working = readDatabase() ?? upgraded;
  }

  // Upgrade Step 5 databases seamlessly to Step 6 (without altering finalized statement snapshotHashes)
  if (
    !working.version ||
    working.version < 6 ||
    !Array.isArray(working.aiSettings) ||
    !Array.isArray(working.insights)
  ) {
    const v6Db: RentFlowDatabase = {
      ...working,
      version: 6,
      organizations: (working.organizations ?? []).map((org) => ({
        ...org,
        defaultLanguage: org.defaultLanguage ?? 'en',
      })),
      aiSettings: working.aiSettings ?? [],
      aiCallLogs: working.aiCallLogs ?? [],
      aiFeedbacks: working.aiFeedbacks ?? [],
      extractionJobs: working.extractionJobs ?? [],
      messageDrafts: working.messageDrafts ?? [],
      messageLogs: working.messageLogs ?? [],
      assistantConversations: working.assistantConversations ?? [],
      assistantMessages: working.assistantMessages ?? [],
      insights: working.insights ?? [],
    };

    // Populate template narratives ONLY on DRAFT statements lacking one (never touch FINAL/PAID)
    writeDatabase(v6Db);
    const prevScope = getActiveTenantOrganizationId();
    setActiveTenantOrganizationId('platform');
    try {
      for (const stmt of v6Db.ownerStatements) {
        if (stmt.status === 'DRAFT' && !stmt.narrative) {
          const owner = ownerRepository.findById(stmt.ownerId, stmt.organizationId);
          if (owner) {
            const { templateNarrative } = narrativeService.buildNarrativeForStatementData({
              organizationId: stmt.organizationId,
              statement: stmt,
              ownerName: owner.fullName,
              language: 'en',
            });
            ownerStatementRepository.update(
              stmt.id,
              {
                narrative: templateNarrative,
                narrativeGeneratedBy: 'TEMPLATE',
                narrativeUpdatedAt: new Date().toISOString(),
              },
              stmt.organizationId
            );
          }
        }
      }
    } finally {
      setActiveTenantOrganizationId(prevScope);
    }

    const latest = readDatabase() ?? v6Db;
    if ((latest.aiSettings ?? []).length === 0) {
      applyStep6SeedAiData(latest);
    } else {
      latest.version = 6;
      writeDatabase(latest);
    }
  }
}

export function resetSeedDatabase(): void {
  if (typeof window !== 'undefined' && window.localStorage) {
    mockGatewayActions.clearAllMockState();
    writeSimulatedCorruption(false);
  }
  writeDatabase(createSeedDatabase());
  writeSession(null);
  setActiveTenantOrganizationId(null);
}
