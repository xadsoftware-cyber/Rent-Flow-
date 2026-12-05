/**
 * Pure invoice schedule generator for Step 2 leases.
 * Computes exact minor-unit period charges, handles partial start/end periods via
 * daily rate = annualRent / 365, and absorbs rounding drift in the final invoice
 * so generated period totals match the exact contract value.
 */
import type { LeaseFrequency } from '@/src/domain/types';
import {
  addDaysIso,
  addMonthsIso,
  clampDayInMonth,
  daysInMonthUTC,
  diffDaysInclusive,
  formatIsoDateUTC,
  parseIsoDateUTC,
} from './date';

export interface ScheduledInvoiceItem {
  periodStart: string;
  periodEnd: string;
  dueDate: string;
  amountMinor: number;
  idempotencyKey: string;
  isPartial: boolean;
}

export interface GenerateScheduleInput {
  leaseId: string;
  startDate: string;
  endDate: string;
  /**
   * Rent amount per billing period (matching frequency), in integer minor units.
   */
  rentAmountMinor: number;
  frequency: LeaseFrequency;
  dueDay: number;
}

export function getMonthsPerFrequency(frequency: LeaseFrequency): number {
  switch (frequency) {
    case 'MONTHLY':
      return 1;
    case 'QUARTERLY':
      return 3;
    case 'YEARLY':
      return 12;
  }
}

export function getAnnualRentMinor(rentAmountMinor: number, frequency: LeaseFrequency): number {
  switch (frequency) {
    case 'MONTHLY':
      return rentAmountMinor * 12;
    case 'QUARTERLY':
      return rentAmountMinor * 4;
    case 'YEARLY':
      return rentAmountMinor;
  }
}

export function calculateProratedAmountMinor(
  annualRentMinor: number,
  periodStart: string,
  periodEnd: string
): number {
  const days = Math.max(1, diffDaysInclusive(periodStart, periodEnd));
  return Math.round((annualRentMinor * days) / 365);
}

/**
 * Computes exact total contract value across [startDate..endDate].
 * Full billing periods get `rentAmountMinor`; any remaining trailing partial
 * period uses daily rate = annualRentMinor / 365.
 */
export function computeContractTotalMinor(
  startDate: string,
  endDate: string,
  rentAmountMinor: number,
  frequency: LeaseFrequency
): number {
  const monthsStep = getMonthsPerFrequency(frequency);
  const annualRentMinor = getAnnualRentMinor(rentAmountMinor, frequency);

  let cursor = startDate;
  let fullPeriods = 0;

  while (cursor <= endDate) {
    const nextCycleStart = addMonthsIso(cursor, monthsStep);
    const fullCycleEnd = addDaysIso(nextCycleStart, -1);
    if (fullCycleEnd <= endDate) {
      fullPeriods += 1;
      cursor = nextCycleStart;
    } else {
      break;
    }
  }

  let total = fullPeriods * rentAmountMinor;
  if (cursor <= endDate) {
    total += calculateProratedAmountMinor(annualRentMinor, cursor, endDate);
  }
  return total;
}

function getCycleEndForCalendarBoundary(
  periodStart: string,
  monthsStep: number,
  dueDay: number
): string {
  const start = parseIsoDateUTC(periodStart);
  const startDay = start.getUTCDate();

  if (monthsStep === 1) {
    // If starting on the 1st of a month, standard calendar month end
    if (startDay === 1) {
      const y = start.getUTCFullYear();
      const m = start.getUTCMonth();
      return formatIsoDateUTC(new Date(Date.UTC(y, m, daysInMonthUTC(y, m))));
    }
    // Partial first month ends on the day before the next dueDay (or end of month if dueDay === 1)
    if (dueDay === 1) {
      const y = start.getUTCFullYear();
      const m = start.getUTCMonth();
      return formatIsoDateUTC(new Date(Date.UTC(y, m, daysInMonthUTC(y, m))));
    }
    if (startDay < dueDay) {
      return addDaysIso(clampDayInMonth(start.getUTCFullYear(), start.getUTCMonth(), dueDay), -1);
    }
    // Next month's dueDay minus 1
    const nextMonth = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));
    return addDaysIso(
      clampDayInMonth(nextMonth.getUTCFullYear(), nextMonth.getUTCMonth(), dueDay),
      -1
    );
  }

  // Quarterly / Yearly: align to dueDay after monthsStep months, minus 1 day
  const shifted = addMonthsIso(periodStart, monthsStep);
  const shiftedDate = parseIsoDateUTC(shifted);
  const alignedNextStart = clampDayInMonth(
    shiftedDate.getUTCFullYear(),
    shiftedDate.getUTCMonth(),
    dueDay
  );
  const candidateEnd = addDaysIso(alignedNextStart, -1);
  if (candidateEnd >= periodStart) {
    return candidateEnd;
  }
  return addDaysIso(addMonthsIso(periodStart, monthsStep), -1);
}

/**
 * Pure deterministic invoice schedule generator.
 * - Handles partial first & last periods when startDate / endDate do not align cleanly.
 * - Guarantees sum(invoices.amountMinor) === computeContractTotalMinor(...) by absorbing
 *   any integer rounding remainder into the final invoice.
 * - Assigns stable idempotencyKey `lease_${leaseId}_${periodStart}`.
 */
export function generateLeaseInvoiceSchedule(
  input: GenerateScheduleInput
): ScheduledInvoiceItem[] {
  const { leaseId, startDate, endDate, rentAmountMinor, frequency, dueDay } = input;
  if (endDate < startDate || rentAmountMinor <= 0) {
    return [];
  }

  const monthsStep = getMonthsPerFrequency(frequency);
  const annualRentMinor = getAnnualRentMinor(rentAmountMinor, frequency);
  const targetContractTotal = computeContractTotalMinor(
    startDate,
    endDate,
    rentAmountMinor,
    frequency
  );

  const items: ScheduledInvoiceItem[] = [];
  let cursor = startDate;
  let safety = 0;

  while (cursor <= endDate && safety < 600) {
    safety += 1;

    const cursorDate = parseIsoDateUTC(cursor);
    const alignedStartForMonth = clampDayInMonth(
      cursorDate.getUTCFullYear(),
      cursorDate.getUTCMonth(),
      dueDay
    );

    const naturalEnd =
      cursor === alignedStartForMonth
        ? addDaysIso(addMonthsIso(cursor, monthsStep), -1)
        : getCycleEndForCalendarBoundary(cursor, monthsStep, dueDay);

    const isEndTruncated = naturalEnd > endDate;
    const periodEnd = isEndTruncated ? endDate : naturalEnd;

    const expectedFullEnd = addDaysIso(addMonthsIso(cursor, monthsStep), -1);
    const isFullPeriod = cursor === alignedStartForMonth && periodEnd === expectedFullEnd;

    const amountMinor = isFullPeriod
      ? rentAmountMinor
      : calculateProratedAmountMinor(annualRentMinor, cursor, periodEnd);

    // Due date is the start of the period (or clamped dueDay in start month, never earlier than lease startDate)
    const rawDue =
      cursor === startDate
        ? startDate
        : clampDayInMonth(cursorDate.getUTCFullYear(), cursorDate.getUTCMonth(), dueDay);
    const dueDate = rawDue < cursor ? cursor : rawDue;

    items.push({
      periodStart: cursor,
      periodEnd,
      dueDate,
      amountMinor,
      idempotencyKey: `lease_${leaseId}_${cursor}`,
      isPartial: !isFullPeriod,
    });

    cursor = addDaysIso(periodEnd, 1);
  }

  if (items.length > 0) {
    const currentSum = items.reduce((acc, item) => acc + item.amountMinor, 0);
    const delta = targetContractTotal - currentSum;
    if (delta !== 0) {
      const last = items[items.length - 1];
      last.amountMinor = Math.max(0, last.amountMinor + delta);
    }
  }

  return items;
}
