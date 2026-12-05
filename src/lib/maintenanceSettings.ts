import type {
  MaintenanceSettings,
  MaintenanceSlaConfig,
  Organization,
  TicketUrgency,
} from '@/src/domain/types';

export const DEFAULT_MAINTENANCE_SLA: MaintenanceSlaConfig = {
  EMERGENCY: { responseHours: 1, resolutionHours: 4 },
  HIGH: { responseHours: 4, resolutionHours: 24 },
  MEDIUM: { responseHours: 12, resolutionHours: 72 },
  LOW: { responseHours: 24, resolutionHours: 168 },
};

export const DEFAULT_EMERGENCY_KEYWORDS: string[] = [
  'gas leak',
  'smell gas',
  'gas',
  'sparking',
  'sparks',
  'fire',
  'smoke',
  'flood',
  'flooding',
  'burst pipe',
  'no power',
  'blackout',
  'electrocution',
  'locked out',
  'elevator stuck',
  // Arabic safety & emergency phrases
  'تسرب غاز',
  'غاز',
  'حريق',
  'دخان',
  'ماس كهربائي',
  'شرارة',
  'فيضان',
  'انفجار أنبوب',
  'انقطاع الكهرباء',
];

export const DEFAULT_MAINTENANCE_SETTINGS: MaintenanceSettings = {
  maintenanceSla: DEFAULT_MAINTENANCE_SLA,
  approvalReminderHours: 24,
  approvalEscalationHours: 48,
  approvalExpiryHours: 120,
  reapprovalOverrunPercent: 10,
  vendorOfferExpiryHours: 12,
  vendorOfferReminderHours: 6,
  autoCloseCompletedHours: 72,
  emergencyKeywords: DEFAULT_EMERGENCY_KEYWORDS,
  emergencyPhone: '+971 800 7368 3569',
};

export function getOrgMaintenanceSettings(
  org: Organization | null | undefined
): MaintenanceSettings {
  if (!org) {
    return {
      ...DEFAULT_MAINTENANCE_SETTINGS,
      maintenanceSla: { ...DEFAULT_MAINTENANCE_SLA },
      emergencyKeywords: [...DEFAULT_EMERGENCY_KEYWORDS],
    };
  }

  const sla: MaintenanceSlaConfig = {
    EMERGENCY: {
      responseHours:
        org.maintenanceSla?.EMERGENCY?.responseHours ??
        DEFAULT_MAINTENANCE_SLA.EMERGENCY.responseHours,
      resolutionHours:
        org.maintenanceSla?.EMERGENCY?.resolutionHours ??
        DEFAULT_MAINTENANCE_SLA.EMERGENCY.resolutionHours,
    },
    HIGH: {
      responseHours:
        org.maintenanceSla?.HIGH?.responseHours ?? DEFAULT_MAINTENANCE_SLA.HIGH.responseHours,
      resolutionHours:
        org.maintenanceSla?.HIGH?.resolutionHours ?? DEFAULT_MAINTENANCE_SLA.HIGH.resolutionHours,
    },
    MEDIUM: {
      responseHours:
        org.maintenanceSla?.MEDIUM?.responseHours ?? DEFAULT_MAINTENANCE_SLA.MEDIUM.responseHours,
      resolutionHours:
        org.maintenanceSla?.MEDIUM?.resolutionHours ??
        DEFAULT_MAINTENANCE_SLA.MEDIUM.resolutionHours,
    },
    LOW: {
      responseHours:
        org.maintenanceSla?.LOW?.responseHours ?? DEFAULT_MAINTENANCE_SLA.LOW.responseHours,
      resolutionHours:
        org.maintenanceSla?.LOW?.resolutionHours ?? DEFAULT_MAINTENANCE_SLA.LOW.resolutionHours,
    },
  };

  return {
    maintenanceSla: sla,
    approvalReminderHours:
      org.approvalReminderHours ?? DEFAULT_MAINTENANCE_SETTINGS.approvalReminderHours,
    approvalEscalationHours:
      org.approvalEscalationHours ?? DEFAULT_MAINTENANCE_SETTINGS.approvalEscalationHours,
    approvalExpiryHours:
      org.approvalExpiryHours ?? DEFAULT_MAINTENANCE_SETTINGS.approvalExpiryHours,
    reapprovalOverrunPercent:
      org.reapprovalOverrunPercent ?? DEFAULT_MAINTENANCE_SETTINGS.reapprovalOverrunPercent,
    vendorOfferExpiryHours:
      org.vendorOfferExpiryHours ?? DEFAULT_MAINTENANCE_SETTINGS.vendorOfferExpiryHours,
    vendorOfferReminderHours:
      org.vendorOfferReminderHours ?? DEFAULT_MAINTENANCE_SETTINGS.vendorOfferReminderHours,
    autoCloseCompletedHours:
      org.autoCloseCompletedHours ?? DEFAULT_MAINTENANCE_SETTINGS.autoCloseCompletedHours,
    emergencyKeywords:
      org.emergencyKeywords && org.emergencyKeywords.length > 0
        ? [...org.emergencyKeywords]
        : [...DEFAULT_EMERGENCY_KEYWORDS],
    emergencyPhone: org.emergencyPhone ?? DEFAULT_MAINTENANCE_SETTINGS.emergencyPhone,
  };
}

export function computeSlaDeadlines(
  createdAtIso: string,
  urgency: TicketUrgency,
  settings: MaintenanceSettings
): { slaResponseDeadline: string; slaResolutionDeadline: string } {
  const baseMs = new Date(createdAtIso).getTime();
  const rule = settings.maintenanceSla[urgency];
  return {
    slaResponseDeadline: new Date(baseMs + rule.responseHours * 3600_000).toISOString(),
    slaResolutionDeadline: new Date(baseMs + rule.resolutionHours * 3600_000).toISOString(),
  };
}
