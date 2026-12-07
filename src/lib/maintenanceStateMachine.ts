import type { TicketStatus, VendorJobStatus } from '@/src/domain/types';
import { ValidationError } from './errors';

export const TICKET_TRANSITIONS: Record<TicketStatus, readonly TicketStatus[]> = {
  NEW: ['TRIAGED', 'REJECTED', 'CANCELLED'],
  TRIAGED: ['AWAITING_APPROVAL', 'ASSIGNED', 'REJECTED', 'CANCELLED'],
  AWAITING_APPROVAL: ['ASSIGNED', 'IN_PROGRESS', 'TRIAGED', 'REJECTED', 'CANCELLED'],
  ASSIGNED: ['IN_PROGRESS', 'TRIAGED', 'AWAITING_APPROVAL', 'CANCELLED'],
  IN_PROGRESS: ['COMPLETED', 'AWAITING_APPROVAL', 'TRIAGED', 'CANCELLED'],
  COMPLETED: ['CLOSED', 'TRIAGED', 'IN_PROGRESS', 'CANCELLED'],
  CLOSED: ['TRIAGED', 'IN_PROGRESS'],
  REJECTED: [],
  CANCELLED: [],
};

export const VENDOR_JOB_TRANSITIONS: Record<VendorJobStatus, readonly VendorJobStatus[]> = {
  OFFERED: ['ACCEPTED', 'DECLINED', 'EXPIRED', 'CANCELLED'],
  ACCEPTED: ['SCHEDULED', 'IN_PROGRESS', 'CANCELLED'],
  SCHEDULED: ['IN_PROGRESS', 'CANCELLED'],
  IN_PROGRESS: ['DONE', 'CANCELLED'],
  DONE: ['CANCELLED'],
  DECLINED: [],
  EXPIRED: [],
  CANCELLED: [],
};

export function canTransitionTicket(from: TicketStatus, to: TicketStatus): boolean {
  if (from === to) return false;
  return TICKET_TRANSITIONS[from].includes(to);
}

export function assertTicketTransition(from: TicketStatus, to: TicketStatus): void {
  if (!canTransitionTicket(from, to)) {
    throw new ValidationError(
      `Illegal ticket status transition from ${from} to ${to}.`
    );
  }
}

export function canTransitionVendorJob(from: VendorJobStatus, to: VendorJobStatus): boolean {
  if (from === to) return false;
  return VENDOR_JOB_TRANSITIONS[from].includes(to);
}

export function assertVendorJobTransition(from: VendorJobStatus, to: VendorJobStatus): void {
  if (!canTransitionVendorJob(from, to)) {
    throw new ValidationError(
      `Illegal vendor job status transition from ${from} to ${to}.`
    );
  }
}
