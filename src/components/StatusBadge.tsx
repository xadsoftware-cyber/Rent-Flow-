import {
  AlertTriangle,
  Archive,
  Ban,
  CheckCircle2,
  Clock,
  FileEdit,
  KeyRound,
  PauseCircle,
  Send,
  ShieldAlert,
  Wrench,
  XCircle,
} from 'lucide-react';
import type {
  AccountingPeriodStatus,
  ApprovalStatus,
  BuildingStatus,
  ChequeStatus,
  DepositSettlementStatus,
  InvoiceStatus,
  LeaseStatus,
  OrganizationStatus,
  OwnerStatus,
  PaymentStatus,
  PayoutStatus,
  Role,
  StatementStatus,
  TenantStatus,
  TicketStatus,
  TicketUrgency,
  UnitStatus,
  UserStatus,
  VendorJobStatus,
  VendorStatus,
} from '@/src/domain/types';

type BadgeTone = 'emerald' | 'slate' | 'amber' | 'blue' | 'red';

const TONE_CLASSES: Record<BadgeTone, string> = {
  emerald:
    'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800',
  slate:
    'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
  amber:
    'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800',
  blue:
    'bg-blue-50 text-blue-800 border-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-800',
  red:
    'bg-red-50 text-red-800 border-red-200 dark:bg-red-950/60 dark:text-red-300 dark:border-red-800',
};

export function UnitStatusBadge({ status }: { status: UnitStatus }) {
  const config: Record<UnitStatus, { label: string; tone: BadgeTone; Icon: typeof CheckCircle2 }> = {
    OCCUPIED: { label: 'Occupied', tone: 'emerald', Icon: CheckCircle2 },
    VACANT: { label: 'Vacant', tone: 'blue', Icon: KeyRound },
    MAINTENANCE: { label: 'Maintenance', tone: 'amber', Icon: Wrench },
    RESERVED: { label: 'Reserved', tone: 'slate', Icon: Clock },
  };
  const { label, tone, Icon } = config[status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-xs font-medium rounded-md border whitespace-nowrap shrink-0 ${TONE_CLASSES[tone]}`}
    >
      <Icon className="w-3.5 h-3.5 shrink-0" />
      <span>{label}</span>
    </span>
  );
}

export function BuildingStatusBadge({ status }: { status: BuildingStatus }) {
  if (status === 'ARCHIVED') {
    return (
      <span
        className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-xs font-medium rounded-md border whitespace-nowrap shrink-0 ${TONE_CLASSES.slate}`}
      >
        <Archive className="w-3.5 h-3.5 shrink-0" />
        <span>Archived</span>
      </span>
    );
  }
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-xs font-medium rounded-md border whitespace-nowrap shrink-0 ${TONE_CLASSES.emerald}`}
    >
      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
      <span>Active</span>
    </span>
  );
}

export function OrganizationStatusBadge({ status }: { status: OrganizationStatus }) {
  if (status === 'SUSPENDED') {
    return (
      <span
        className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-xs font-medium rounded-md border whitespace-nowrap shrink-0 ${TONE_CLASSES.red}`}
      >
        <PauseCircle className="w-3.5 h-3.5 shrink-0" />
        <span>Suspended</span>
      </span>
    );
  }
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-xs font-medium rounded-md border whitespace-nowrap shrink-0 ${TONE_CLASSES.emerald}`}
    >
      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
      <span>Active</span>
    </span>
  );
}

export function UserStatusBadge({ status }: { status: UserStatus }) {
  if (status === 'DISABLED') {
    return (
      <span
        className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-xs font-medium rounded-md border whitespace-nowrap shrink-0 ${TONE_CLASSES.red}`}
      >
        <Ban className="w-3.5 h-3.5 shrink-0" />
        <span>Disabled</span>
      </span>
    );
  }
  if (status === 'INVITED') {
    return (
      <span
        className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-xs font-medium rounded-md border whitespace-nowrap shrink-0 ${TONE_CLASSES.amber}`}
      >
        <Clock className="w-3.5 h-3.5 shrink-0" />
        <span>Invited</span>
      </span>
    );
  }
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-xs font-medium rounded-md border whitespace-nowrap shrink-0 ${TONE_CLASSES.emerald}`}
    >
      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
      <span>Active</span>
    </span>
  );
}

export function LeaseStatusBadge({ status }: { status: LeaseStatus }) {
  const config: Record<LeaseStatus, { label: string; tone: BadgeTone; Icon: typeof CheckCircle2 }> = {
    DRAFT: { label: 'Draft', tone: 'slate', Icon: FileEdit },
    ACTIVE: { label: 'Active', tone: 'emerald', Icon: CheckCircle2 },
    EXPIRING: { label: 'Expiring', tone: 'amber', Icon: AlertTriangle },
    EXPIRED: { label: 'Expired', tone: 'blue', Icon: Clock },
    TERMINATED: { label: 'Terminated', tone: 'red', Icon: XCircle },
  };
  const { label, tone, Icon } = config[status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-xs font-medium rounded-md border whitespace-nowrap shrink-0 ${TONE_CLASSES[tone]}`}
    >
      <Icon className="w-3.5 h-3.5 shrink-0" />
      <span>{label}</span>
    </span>
  );
}

export function InvoiceStatusBadge({ status }: { status: InvoiceStatus }) {
  const config: Record<InvoiceStatus, { label: string; tone: BadgeTone; Icon: typeof CheckCircle2 }> = {
    DRAFT: { label: 'Draft', tone: 'slate', Icon: FileEdit },
    ISSUED: { label: 'Issued', tone: 'blue', Icon: Send },
    PARTIALLY_PAID: { label: 'Partially Paid', tone: 'amber', Icon: Clock },
    PAID: { label: 'Paid', tone: 'emerald', Icon: CheckCircle2 },
    OVERDUE: { label: 'Overdue', tone: 'red', Icon: AlertTriangle },
    VOID: { label: 'Void', tone: 'slate', Icon: Ban },
  };
  const { label, tone, Icon } = config[status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-xs font-medium rounded-md border whitespace-nowrap shrink-0 ${TONE_CLASSES[tone]}`}
    >
      <Icon className="w-3.5 h-3.5 shrink-0" />
      <span>{label}</span>
    </span>
  );
}

export function PaymentStatusBadge({ status }: { status: PaymentStatus }) {
  const config: Record<PaymentStatus, { label: string; tone: BadgeTone; Icon: typeof CheckCircle2 }> = {
    PENDING: { label: 'Pending', tone: 'amber', Icon: Clock },
    SUCCEEDED: { label: 'Succeeded', tone: 'emerald', Icon: CheckCircle2 },
    FAILED: { label: 'Failed', tone: 'red', Icon: XCircle },
    PARTIALLY_REFUNDED: { label: 'Partial Refund', tone: 'amber', Icon: AlertTriangle },
    REFUNDED: { label: 'Refunded', tone: 'slate', Icon: Ban },
  };
  const { label, tone, Icon } = config[status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-xs font-medium rounded-md border whitespace-nowrap shrink-0 ${TONE_CLASSES[tone]}`}
    >
      <Icon className="w-3.5 h-3.5 shrink-0" />
      <span>{label}</span>
    </span>
  );
}

export function ChequeStatusBadge({ status }: { status: ChequeStatus }) {
  const config: Record<ChequeStatus, { label: string; tone: BadgeTone; Icon: typeof CheckCircle2 }> = {
    RECEIVED: { label: 'Received', tone: 'blue', Icon: Clock },
    DEPOSITED: { label: 'Deposited', tone: 'amber', Icon: Send },
    CLEARED: { label: 'Cleared', tone: 'emerald', Icon: CheckCircle2 },
    BOUNCED: { label: 'Bounced', tone: 'red', Icon: XCircle },
  };
  const { label, tone, Icon } = config[status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-xs font-medium rounded-md border whitespace-nowrap shrink-0 ${TONE_CLASSES[tone]}`}
    >
      <Icon className="w-3.5 h-3.5 shrink-0" />
      <span>{label}</span>
    </span>
  );
}

export function TicketStatusBadge({ status }: { status: TicketStatus }) {
  const config: Record<TicketStatus, { label: string; tone: BadgeTone; Icon: typeof CheckCircle2 }> = {
    NEW: { label: 'New', tone: 'blue', Icon: Clock },
    TRIAGED: { label: 'Triaged', tone: 'slate', Icon: FileEdit },
    AWAITING_APPROVAL: { label: 'Awaiting Approval', tone: 'amber', Icon: AlertTriangle },
    ASSIGNED: { label: 'Assigned', tone: 'blue', Icon: Send },
    IN_PROGRESS: { label: 'In Progress', tone: 'amber', Icon: Wrench },
    COMPLETED: { label: 'Completed', tone: 'emerald', Icon: CheckCircle2 },
    CLOSED: { label: 'Closed', tone: 'emerald', Icon: CheckCircle2 },
    REJECTED: { label: 'Rejected', tone: 'red', Icon: XCircle },
    CANCELLED: { label: 'Cancelled', tone: 'slate', Icon: Ban },
  };
  const { label, tone, Icon } = config[status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-xs font-medium rounded-md border whitespace-nowrap shrink-0 ${TONE_CLASSES[tone]}`}
    >
      <Icon className="w-3.5 h-3.5 shrink-0" />
      <span>{label}</span>
    </span>
  );
}

export function TicketUrgencyBadge({ urgency }: { urgency: TicketUrgency }) {
  const config: Record<TicketUrgency, { label: string; tone: BadgeTone; Icon: typeof Clock }> = {
    LOW: { label: 'Low', tone: 'slate', Icon: Clock },
    MEDIUM: { label: 'Medium', tone: 'blue', Icon: Clock },
    HIGH: { label: 'High', tone: 'amber', Icon: AlertTriangle },
    EMERGENCY: { label: 'Emergency', tone: 'red', Icon: ShieldAlert },
  };
  const { label, tone, Icon } = config[urgency];
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-xs font-semibold rounded-md border whitespace-nowrap shrink-0 ${TONE_CLASSES[tone]}`}
    >
      <Icon className="w-3.5 h-3.5 shrink-0" />
      <span>{label}</span>
    </span>
  );
}

export function ApprovalStatusBadge({ status }: { status: ApprovalStatus }) {
  const config: Record<ApprovalStatus, { label: string; tone: BadgeTone; Icon: typeof Clock }> = {
    PENDING: { label: 'Pending Approval', tone: 'amber', Icon: Clock },
    APPROVED: { label: 'Approved', tone: 'emerald', Icon: CheckCircle2 },
    REJECTED: { label: 'Rejected', tone: 'red', Icon: XCircle },
    EXPIRED: { label: 'Expired', tone: 'slate', Icon: Ban },
    OVERRIDDEN: { label: 'Admin Overridden', tone: 'blue', Icon: ShieldAlert },
  };
  const { label, tone, Icon } = config[status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-xs font-medium rounded-md border whitespace-nowrap shrink-0 ${TONE_CLASSES[tone]}`}
    >
      <Icon className="w-3.5 h-3.5 shrink-0" />
      <span>{label}</span>
    </span>
  );
}

export function VendorJobStatusBadge({ status }: { status: VendorJobStatus }) {
  const config: Record<VendorJobStatus, { label: string; tone: BadgeTone; Icon: typeof Clock }> = {
    OFFERED: { label: 'Offered', tone: 'blue', Icon: Send },
    ACCEPTED: { label: 'Accepted', tone: 'emerald', Icon: CheckCircle2 },
    SCHEDULED: { label: 'Scheduled', tone: 'blue', Icon: Clock },
    IN_PROGRESS: { label: 'In Progress', tone: 'amber', Icon: Wrench },
    DONE: { label: 'Done', tone: 'emerald', Icon: CheckCircle2 },
    DECLINED: { label: 'Declined', tone: 'red', Icon: XCircle },
    CANCELLED: { label: 'Cancelled', tone: 'slate', Icon: Ban },
    EXPIRED: { label: 'Offer Expired', tone: 'slate', Icon: Clock },
  };
  const { label, tone, Icon } = config[status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-xs font-medium rounded-md border whitespace-nowrap shrink-0 ${TONE_CLASSES[tone]}`}
    >
      <Icon className="w-3.5 h-3.5 shrink-0" />
      <span>{label}</span>
    </span>
  );
}

export function SlaBadge({
  breachedResponse,
  breachedResolution,
  resolutionDeadline,
  status,
}: {
  breachedResponse?: boolean;
  breachedResolution?: boolean;
  resolutionDeadline: string;
  status: TicketStatus;
}) {
  if (status === 'CLOSED' || status === 'CANCELLED' || status === 'REJECTED') {
    return (
      <span
        className={`inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium rounded-md border whitespace-nowrap shrink-0 ${
          breachedResolution ? TONE_CLASSES.amber : TONE_CLASSES.slate
        }`}
      >
        <Clock className="w-3 h-3 shrink-0" />
        <span>{breachedResolution ? 'Resolved (Late)' : 'SLA Closed'}</span>
      </span>
    );
  }
  const nowMs = Date.now();
  const resMs = new Date(resolutionDeadline).getTime();
  const isBreached = Boolean(breachedResolution || breachedResponse || nowMs > resMs);
  if (isBreached) {
    return (
      <span
        className={`inline-flex items-center gap-1 px-2 py-0.5 text-xs font-semibold rounded-md border whitespace-nowrap shrink-0 ${TONE_CLASSES.red}`}
      >
        <AlertTriangle className="w-3 h-3 shrink-0" />
        <span>SLA Breached</span>
      </span>
    );
  }
  const hrsLeft = Math.max(0, Math.round((resMs - nowMs) / 3_600_000));
  const tone: BadgeTone = hrsLeft <= 4 ? 'amber' : 'emerald';
  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium rounded-md border whitespace-nowrap shrink-0 tabular-nums ${TONE_CLASSES[tone]}`}
    >
      <Clock className="w-3 h-3 shrink-0" />
      <span>{hrsLeft >= 48 ? `${Math.round(hrsLeft / 24)}d left` : `${hrsLeft}h left`}</span>
    </span>
  );
}

export function PersonStatusBadge({
  status,
}: {
  status: TenantStatus | OwnerStatus | VendorStatus;
}) {
  if (status === 'ACTIVE') {
    return (
      <span
        className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-xs font-medium rounded-md border whitespace-nowrap shrink-0 ${TONE_CLASSES.emerald}`}
      >
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
        <span>Active</span>
      </span>
    );
  }
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-xs font-medium rounded-md border whitespace-nowrap shrink-0 ${TONE_CLASSES.slate}`}
    >
      <Archive className="w-3.5 h-3.5 shrink-0" />
      <span>{status === 'FORMER' ? 'Former' : 'Inactive'}</span>
    </span>
  );
}

export function StatementStatusBadge({ status }: { status: StatementStatus }) {
  const config: Record<StatementStatus, { label: string; tone: BadgeTone; Icon: typeof Clock }> = {
    DRAFT: { label: 'Draft', tone: 'slate', Icon: FileEdit },
    FINAL: { label: 'Final', tone: 'blue', Icon: CheckCircle2 },
    PAID: { label: 'Paid', tone: 'emerald', Icon: CheckCircle2 },
    VOID: { label: 'Void', tone: 'red', Icon: Ban },
  };
  const { label, tone, Icon } = config[status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-xs font-medium rounded-md border whitespace-nowrap shrink-0 ${TONE_CLASSES[tone]}`}
    >
      <Icon className="w-3.5 h-3.5 shrink-0" />
      <span>{label}</span>
    </span>
  );
}

export function PayoutStatusBadge({ status }: { status: PayoutStatus }) {
  const config: Record<PayoutStatus, { label: string; tone: BadgeTone; Icon: typeof Clock }> = {
    PENDING: { label: 'Pending', tone: 'amber', Icon: Clock },
    PAID: { label: 'Paid', tone: 'emerald', Icon: CheckCircle2 },
    FAILED: { label: 'Failed', tone: 'red', Icon: XCircle },
    REVERSED: { label: 'Reversed', tone: 'slate', Icon: Ban },
  };
  const { label, tone, Icon } = config[status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-xs font-medium rounded-md border whitespace-nowrap shrink-0 ${TONE_CLASSES[tone]}`}
    >
      <Icon className="w-3.5 h-3.5 shrink-0" />
      <span>{label}</span>
    </span>
  );
}

export function PeriodStatusBadge({ status }: { status: AccountingPeriodStatus }) {
  const tone: BadgeTone = status === 'OPEN' ? 'emerald' : 'slate';
  const Icon = status === 'OPEN' ? CheckCircle2 : Archive;
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-xs font-medium rounded-md border whitespace-nowrap shrink-0 ${TONE_CLASSES[tone]}`}
    >
      <Icon className="w-3.5 h-3.5 shrink-0" />
      <span>{status === 'OPEN' ? 'Open' : 'Closed'}</span>
    </span>
  );
}

export function IntegrityStatusBadge({ status }: { status: 'PASS' | 'FAIL' }) {
  const tone: BadgeTone = status === 'PASS' ? 'emerald' : 'red';
  const Icon = status === 'PASS' ? CheckCircle2 : AlertTriangle;
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-xs font-semibold rounded-md border whitespace-nowrap shrink-0 ${TONE_CLASSES[tone]}`}
    >
      <Icon className="w-3.5 h-3.5 shrink-0" />
      <span>{status}</span>
    </span>
  );
}

export function SettlementStatusBadge({ status }: { status: DepositSettlementStatus }) {
  const config: Record<
    DepositSettlementStatus,
    { label: string; tone: BadgeTone; Icon: typeof Clock }
  > = {
    DRAFT: { label: 'Draft', tone: 'amber', Icon: FileEdit },
    COMPLETED: { label: 'Completed', tone: 'emerald', Icon: CheckCircle2 },
    CANCELLED: { label: 'Cancelled', tone: 'slate', Icon: Ban },
  };
  const { label, tone, Icon } = config[status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-xs font-medium rounded-md border whitespace-nowrap shrink-0 ${TONE_CLASSES[tone]}`}
    >
      <Icon className="w-3.5 h-3.5 shrink-0" />
      <span>{label}</span>
    </span>
  );
}

export function formatRoleLabel(role: Role): string {
  const labels: Record<Role, string> = {
    SUPER_ADMIN: 'Super Admin',
    AGENCY_ADMIN: 'Agency Admin',
    BUILDING_MANAGER: 'Building Manager',
    OWNER: 'Owner',
    TENANT: 'Tenant',
    VENDOR: 'Vendor',
  };
  return labels[role];
}
